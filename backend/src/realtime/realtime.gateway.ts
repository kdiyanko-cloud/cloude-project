import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { IncomingMessage } from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { Role } from '../common/enums';
import { RedisService } from '../redis/redis.service';
import { Envelope, envelope, rooms } from './events';
import { DeviceSession } from '../database/entities';
import { AppKind } from '../common/enums';
import { haversineMeters } from '../common/geo';

interface Client {
  ws: WebSocket;
  userId: string;
  role: Role;
  restaurantId: string | null;
  deviceId: string;
  app: AppKind | null;
  versionCode: number;
  alive: boolean;
  lastPoint?: { lat: number; lng: number; t: number };
  rooms: Set<string>;
}

type LocationHandler = (courierId: string, p: { lat: number; lng: number; heading?: number; speed?: number; accuracy?: number; recordedAt: string }) => void | Promise<void>;
type AckHandler = (userId: string, eventId: string) => void;

const CHANNEL = 'yoyo:events';

/**
 * WebSocket nativ (`ws`), nu Socket.IO, ca să poată fi consumat simplu din OkHttp și din ClientWebSocket (.NET).
 * Mesajele către camere trec prin Redis pub/sub, deci funcționează și cu mai multe instanțe backend.
 */
@Injectable()
export class RealtimeGateway implements OnModuleInit {
  private readonly log = new Logger('Realtime');
  private wss!: WebSocketServer;
  private readonly clients = new Set<Client>();
  onLocation: LocationHandler = () => undefined;
  onAck: AckHandler = () => undefined;

  constructor(
    private readonly jwt: JwtService,
    private readonly redis: RedisService,
    @InjectRepository(DeviceSession) private readonly devices: Repository<DeviceSession>,
  ) {}

  /** Atașat serverului HTTP din main.ts, pe ruta /ws. */
  attach(server: import('http').Server) {
    this.wss = new WebSocketServer({ server, path: '/ws' });
    this.wss.on('connection', (ws, req) => void this.onConnection(ws, req));
    setInterval(() => this.heartbeat(), 25_000).unref();
  }

  async onModuleInit() {
    await this.redis.sub.subscribe(CHANNEL);
    this.redis.sub.on('message', (_c, raw) => {
      try {
        const { room, msg } = JSON.parse(raw) as { room: string; msg: Envelope };
        this.deliverLocal(room, msg);
      } catch (e) { this.log.warn('mesaj redis invalid ' + e); }
    });
  }

  /** Trimite un eveniment către o cameră, pe toate instanțele. */
  emit(room: string, type: Envelope['type'], data: unknown) {
    void this.redis.client.publish(CHANNEL, JSON.stringify({ room, msg: envelope(type, data) }));
  }

  isCourierConnected(id: string): boolean {
    for (const c of this.clients) if (c.userId === id && c.role === Role.COURIER) return true;
    return false;
  }

  private deliverLocal(room: string, msg: Envelope) {
    const raw = JSON.stringify(msg);
    for (const c of this.clients) if (c.rooms.has(room) && c.ws.readyState === WebSocket.OPEN) c.ws.send(raw);
  }

  private async onConnection(ws: WebSocket, req: IncomingMessage) {
    const url = new URL(req.url ?? '', 'http://x');
    let claims: { sub: string; role: Role; rid?: string | null; typ: string };
    try {
      claims = this.jwt.verify(url.searchParams.get('token') ?? '');
      if (claims.typ !== 'access') throw new Error('typ');
    } catch {
      ws.close(4401, 'TOKEN_INVALID');
      return;
    }
    const appHeader = String(req.headers['x-app'] ?? url.searchParams.get('app') ?? '').toUpperCase();
    const c: Client = {
      ws,
      userId: claims.sub,
      role: claims.role,
      restaurantId: claims.rid ?? null,
      deviceId: String(req.headers['x-device-id'] ?? url.searchParams.get('device') ?? ''),
      app: (Object.values(AppKind) as string[]).includes(appHeader) ? (appHeader as AppKind) : null,
      versionCode: Number(req.headers['x-app-version'] ?? url.searchParams.get('v') ?? 0) || 0,
      alive: true,
      rooms: new Set(),
    };
    this.join(c);
    this.clients.add(c);
    ws.on('pong', () => { c.alive = true; });
    ws.on('message', (data) => void this.onMessage(c, data.toString()));
    ws.on('close', () => void this.onClose(c));
    ws.on('error', () => ws.terminate());

    ws.send(JSON.stringify(envelope('hello', { userId: c.userId, role: c.role, serverTime: new Date().toISOString(), heartbeatSec: 25 })));
    if (c.role === Role.COURIER) this.emit(rooms.admins, 'courier.presence', { courierId: c.userId, online: true });
    await this.touchDevice(c, true);
  }

  private join(c: Client) {
    c.rooms.add(rooms.app(c.app ?? c.role));
    if (c.deviceId) c.rooms.add(rooms.device(c.deviceId));
    switch (c.role) {
      case Role.ADMIN: c.rooms.add(rooms.admins); break;
      case Role.RESTAURANT: if (c.restaurantId) c.rooms.add(rooms.restaurant(c.restaurantId)); break;
      case Role.COURIER: c.rooms.add(rooms.courier(c.userId)); break;
      case Role.CUSTOMER: c.rooms.add(rooms.customer(c.userId)); break;
    }
  }

  private async onMessage(c: Client, text: string) {
    let m: Envelope<any>;
    try { m = JSON.parse(text); } catch { return; }
    switch (m.type) {
      case 'ping': c.ws.send(JSON.stringify(envelope('pong', {}))); break;
      case 'ack': this.onAck(c.userId, String(m.data?.eventId ?? '')); break;
      case 'location.update': {
        if (c.role !== Role.COURIER) return;
        const { lat, lng, accuracy } = m.data ?? {};
        if (typeof lat !== 'number' || typeof lng !== 'number' || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
        if (typeof accuracy === 'number' && accuracy > 100) return; // semnal prea slab
        const now = Date.parse(m.data.recordedAt ?? '') || Date.now();
        if (c.lastPoint) {
          const dt = Math.max(1, (now - c.lastPoint.t) / 1000);
          const kmh = (haversineMeters(c.lastPoint.lat, c.lastPoint.lng, lat, lng) / dt) * 3.6;
          if (kmh > 200) return; // salt imposibil: GPS fals sau defect
        }
        c.lastPoint = { lat, lng, t: now };
        await this.redis.setCourierLocation(c.userId, lat, lng);
        await this.onLocation(c.userId, { lat, lng, heading: m.data.heading, speed: m.data.speed, accuracy, recordedAt: new Date(now).toISOString() });
        this.emit(rooms.admins, 'courier.location', { courierId: c.userId, lat, lng, heading: m.data.heading ?? null });
        break;
      }
    }
  }

  private async onClose(c: Client) {
    this.clients.delete(c);
    if (c.role === Role.COURIER && !this.isCourierConnected(c.userId)) {
      await this.redis.removeCourier(c.userId);
      this.emit(rooms.admins, 'courier.presence', { courierId: c.userId, online: false });
    }
    await this.touchDevice(c, false);
  }

  private async touchDevice(c: Client, online: boolean) {
    if (!c.deviceId || !c.app) return;
    await this.devices.upsert(
      { deviceId: c.deviceId, app: c.app, userId: c.userId, versionCode: c.versionCode, online, lastSeenAt: new Date() },
      ['deviceId'],
    );
  }

  private heartbeat() {
    for (const c of this.clients) {
      if (!c.alive) { c.ws.terminate(); continue; }
      c.alive = false;
      c.ws.ping();
    }
  }
}
