import { DurableObject } from 'cloudflare:workers';
import { APP_KINDS, type AppKind, type EventType, type Role, rooms } from './enums';
import type { Env } from './env';
import { first, run } from './db';
import { sweep } from './dispatch';
import { haversineMeters } from './geo';
import type { CourierPos, Ctx, HubApi } from './hubapi';
import { now } from './http';

/** Plicul de mesaj WebSocket, identic cu cel din Kotlin și C#: {type,id,ts,data}. */
function envelope(type: EventType, data: unknown) {
  return { type, id: 'evt_' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36), ts: new Date().toISOString(), data };
}

/** Starea unui socket. Se păstrează în conexiune (serializeAttachment), deci supraviețuiește „hibernării” obiectului. */
interface Att {
  userId: string;
  role: Role;
  restaurantId: string | null;
  deviceId: string;
  app: AppKind | null;
  versionCode: number;
  lat?: number;
  lng?: number;
  seenAt?: number;
  lp?: [number, number, number]; // ultimul punct GPS acceptat: lat, lng, timp
  savedAt?: number; // ultima scriere în istoricul GPS
}

const COURIER_FRESH_MS = 60_000;

/**
 * Hub-ul de timp real: un singur Durable Object pentru tot sistemul.
 *  - ține conexiunile WebSocket (API-ul „hibernation”: obiectul doarme când nu e trafic și nu costă timp de rulare);
 *  - camerele sunt etichete (tags) pe socket: `restaurant:<id>`, `courier:<id>`, `admins` etc.;
 *  - poziția curierilor stă în atașamentul socketului (înlocuiește Redis GEO);
 *  - alarma înlocuiește temporizatoarele și sweep-ul din Node: expiră ofertele de 30 s și reia dispeceratul.
 */
export class Hub extends DurableObject<Env> {
  /* ---------- conectare ---------- */
  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected websocket', { status: 426 });
    const h = req.headers;
    const appRaw = (h.get('x-yoyo-app') ?? '').toUpperCase();
    const att: Att = {
      userId: h.get('x-yoyo-user') ?? '',
      role: (h.get('x-yoyo-role') ?? 'CUSTOMER') as Role,
      restaurantId: h.get('x-yoyo-rid') || null,
      deviceId: h.get('x-yoyo-device') ?? '',
      app: (APP_KINDS as readonly string[]).includes(appRaw) ? (appRaw as AppKind) : null,
      versionCode: Number(h.get('x-yoyo-version')) || 0,
    };
    const tags = [rooms.app(att.app ?? att.role), `role:${att.role}`];
    if (att.deviceId) tags.push(rooms.device(att.deviceId));
    switch (att.role) {
      case 'ADMIN': tags.push(rooms.admins); break;
      case 'RESTAURANT': if (att.restaurantId) tags.push(rooms.restaurant(att.restaurantId)); break;
      case 'COURIER': tags.push(rooms.courier(att.userId)); break;
      case 'CUSTOMER': tags.push(rooms.customer(att.userId)); break;
    }
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, tags);
    server.serializeAttachment(att);
    server.send(JSON.stringify(envelope('hello', { userId: att.userId, role: att.role, serverTime: now(), heartbeatSec: 25 })));
    if (att.role === 'COURIER') await this.emit([rooms.admins], 'courier.presence', { courierId: att.userId, online: true });
    await this.touchDevice(att, true);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    let m: { type?: string; data?: any };
    try { m = JSON.parse(message); } catch { return; }
    const att = ws.deserializeAttachment() as Att | null;
    if (!att) return;
    switch (m.type) {
      case 'ping': ws.send(JSON.stringify(envelope('pong', {}))); break;
      case 'ack': break; // confirmările nu se mai păstrează nicăieri; păstrate în contract pentru clienți
      case 'location.update': await this.onLocation(ws, att, m.data ?? {}); break;
    }
  }

  async webSocketClose(ws: WebSocket, code: number, _reason: string, _wasClean: boolean): Promise<void> {
    try { ws.close(code >= 1000 && code < 5000 && code !== 1005 && code !== 1006 && code !== 1015 ? code : 1000, 'closing'); } catch { /* deja închis */ }
    await this.onGone(ws);
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    try { ws.close(1011, 'error'); } catch { /* deja închis */ }
    await this.onGone(ws);
  }

  private async onGone(ws: WebSocket) {
    const att = ws.deserializeAttachment() as Att | null;
    if (!att) return;
    if (att.role === 'COURIER') {
      const others = this.ctx.getWebSockets(rooms.courier(att.userId)).filter((s) => s !== ws && s.readyState === WebSocket.OPEN);
      if (!others.length) await this.emit([rooms.admins], 'courier.presence', { courierId: att.userId, online: false });
    }
    await this.touchDevice(att, false);
  }

  /* ---------- poziția curierilor ---------- */
  private async onLocation(ws: WebSocket, att: Att, d: any) {
    if (att.role !== 'COURIER') return;
    const { lat, lng, accuracy } = d;
    if (typeof lat !== 'number' || typeof lng !== 'number' || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
    if (typeof accuracy === 'number' && accuracy > 100) return; // semnal prea slab
    const t = Date.parse(d.recordedAt ?? '') || Date.now();
    if (att.lp) {
      const dt = Math.max(1, (t - att.lp[2]) / 1000);
      const kmh = (haversineMeters(att.lp[0], att.lp[1], lat, lng) / dt) * 3.6;
      if (kmh > 200) return; // salt imposibil: GPS fals sau defect
    }
    att.lp = [lat, lng, t];
    att.lat = lat; att.lng = lng; att.seenAt = Date.now();

    // Istoricul GPS se scrie cel mult o dată la 30 s per curier; poziția curentă stă doar în atașament.
    if (Date.now() - (att.savedAt ?? 0) >= 30_000) {
      att.savedAt = Date.now();
      ws.serializeAttachment(att);
      await this.saveHistory(att.userId, { lat, lng, heading: d.heading, speed: d.speed, accuracy, recordedAt: new Date(t).toISOString() });
    } else {
      ws.serializeAttachment(att);
    }
    await this.emit([rooms.admins], 'courier.location', { courierId: att.userId, lat, lng, heading: d.heading ?? null });
  }

  private async saveHistory(courierId: string, p: { lat: number; lng: number; heading?: number; speed?: number; accuracy?: number; recordedAt: string }) {
    const db = this.env.DB;
    const ord = await first<{ id: string; customer_id: string }>(db,
      `SELECT id, customer_id FROM orders WHERE courier_id=? AND status IN ('ASSIGNED','PICKED_UP','DELIVERING') ORDER BY created_at DESC LIMIT 1`, courierId);
    await run(db,
      'INSERT INTO courier_locations (id, courier_id, lat, lng, heading, speed, accuracy, order_id, recorded_at) VALUES (?,?,?,?,?,?,?,?,?)',
      crypto.randomUUID(), courierId, p.lat, p.lng, p.heading ?? null, p.speed ?? null, p.accuracy ?? null, ord?.id ?? null, p.recordedAt);
    if (ord) await this.emit([rooms.customer(ord.customer_id)], 'courier.location', { courierId, orderId: ord.id, lat: p.lat, lng: p.lng, heading: p.heading ?? null });
  }

  private async touchDevice(att: Att, online: boolean) {
    if (!att.deviceId || !att.app) return;
    await run(this.env.DB,
      `INSERT INTO device_sessions (device_id, app, user_id, version_code, online, last_seen_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT(device_id) DO UPDATE SET app=excluded.app, user_id=excluded.user_id, version_code=excluded.version_code, online=excluded.online, last_seen_at=excluded.last_seen_at`,
      att.deviceId, att.app, att.userId, att.versionCode, online ? 1 : 0, now());
  }

  /* ---------- apeluri RPC din Worker ---------- */
  /** Trimite un eveniment către una sau mai multe camere; un socket aflat în mai multe camere îl primește o singură dată. */
  async emit(roomList: string[], type: EventType, data: unknown): Promise<void> {
    const raw = JSON.stringify(envelope(type, data));
    const seen = new Set<WebSocket>();
    for (const room of roomList) {
      for (const ws of this.ctx.getWebSockets(room)) {
        if (seen.has(ws) || ws.readyState !== WebSocket.OPEN) continue;
        seen.add(ws);
        try { ws.send(raw); } catch { /* socket în curs de închidere */ }
      }
    }
  }

  /** Curierii conectați, activi în ultimele 60 s, la cel mult `radiusM` metri, cei mai apropiați primii. */
  async nearbyCouriers(lat: number, lng: number, radiusM: number, limit = 10): Promise<{ id: string; distanceM: number }[]> {
    const out = new Map<string, number>();
    for (const c of await this.courierPositions()) {
      if (Date.now() - c.seenAt > COURIER_FRESH_MS) continue;
      const d = Math.round(haversineMeters(lat, lng, c.lat, c.lng));
      if (d <= radiusM && d < (out.get(c.id) ?? Infinity)) out.set(c.id, d);
    }
    return [...out].map(([id, distanceM]) => ({ id, distanceM })).sort((a, b) => a.distanceM - b.distanceM).slice(0, limit);
  }

  /** Ultima poziție cunoscută a fiecărui curier conectat. */
  async courierPositions(): Promise<CourierPos[]> {
    const best = new Map<string, CourierPos>();
    for (const ws of this.ctx.getWebSockets('role:COURIER')) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const a = ws.deserializeAttachment() as Att | null;
      if (!a || a.lat === undefined || a.lng === undefined) continue;
      const prev = best.get(a.userId);
      if (!prev || (a.seenAt ?? 0) > prev.seenAt) best.set(a.userId, { id: a.userId, lat: a.lat, lng: a.lng, seenAt: a.seenAt ?? 0 });
    }
    return [...best.values()];
  }

  /** Programează o verificare rapidă a ofertelor și a comenzilor fără curier. */
  async kick(): Promise<void> {
    const cur = await this.ctx.storage.getAlarm();
    if (cur === null || cur > Date.now() + 5_000) await this.ctx.storage.setAlarm(Date.now() + 1_000);
  }

  async alarm(): Promise<void> {
    let next: number | null = null;
    try {
      const noCouriers = this.ctx.getWebSockets('role:COURIER').length === 0;
      next = await sweep(this.localCtx(), noCouriers ? 60_000 : 15_000);
    } catch (e) {
      console.error('hub alarm: ' + e);
      next = Date.now() + 15_000;
    }
    if (next !== null) await this.ctx.storage.setAlarm(Math.max(next, Date.now() + 1_000));
  }

  private localCtx(): Ctx {
    const hub: HubApi = {
      emit: async (r, t, d) => this.emit(Array.isArray(r) ? r : [r], t, d),
      nearbyCouriers: (la, ln, r, l) => this.nearbyCouriers(la, ln, r, l),
      courierPositions: () => this.courierPositions(),
      kick: async () => { /* suntem deja în alarmă: sweep calculează singur următoarea trezire */ },
    };
    return { env: this.env, db: this.env.DB, hub };
  }
}
