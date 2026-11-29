import { Hono } from 'hono';
import { z } from 'zod';
import { hashPassword } from '../auth';
import { all, first, marks, run, stmt } from '../db';
import { dispatch } from '../dispatch';
import { APP_COMMANDS, APP_KINDS, type AppKind, type OrderStatus } from '../enums';
import { HttpError, err, notFound, now, parse, uuid } from '../http';
import { chunk, dto, getSettings, transition, withItems } from '../orders';
import { type OrderRow, settingsDto, voucherDto } from '../rows';
import { dayStartUtc, localDay } from '../time';
import * as upd from '../updates';
import { type AppEnv, body, requireAuth, withCtx } from './middleware';

export const admin = new Hono<AppEnv>();
admin.use('*', withCtx, requireAuth('ADMIN'));

const appOf = (s: string): AppKind => {
  const a = s.toUpperCase();
  if (!(APP_KINDS as readonly string[]).includes(a)) throw err(400, 'BAD_APP', 'Aplicație necunoscută');
  return a as AppKind;
};
const like = (s: string) => '%' + s.replace(/[\\%_]/g, (m) => '\\' + m) + '%';

/* ---------- comenzi ---------- */
admin.get('/orders', async (c) => {
  const status = c.req.query('status');
  const q = c.req.query('q')?.trim();
  const limit = Math.min(500, Number(c.req.query('limit')) || 200);
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (status) { const s = status.split(','); where.push(`status IN (${marks(s.length)})`); params.push(...s); }
  if (q) {
    where.push(`(CAST(short_code AS TEXT) = ? OR dropoff_address LIKE ? ESCAPE '\\'
      OR restaurant_id IN (SELECT id FROM restaurants WHERE name LIKE ? ESCAPE '\\')
      OR customer_id IN (SELECT id FROM users WHERE name LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\')
      OR courier_id IN (SELECT id FROM users WHERE name LIKE ? ESCAPE '\\'))`);
    const l = like(q);
    params.push(q.replace('#', '').trim(), l, l, l, l, l);
  }
  const rows = await all<OrderRow>(c.env.DB, `SELECT * FROM orders ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ?`, ...params, limit);
  const full = await withItems(c.env.DB, rows);
  const ids = [...new Set(rows.flatMap((o) => [o.restaurant_id, o.customer_id, o.courier_id].filter(Boolean) as string[]))];
  const names = new Map<string, string>();
  for (const part of chunk(ids)) {
    for (const r of await all(c.env.DB, `SELECT id, name FROM restaurants WHERE id IN (${marks(part.length)})`, ...part)) names.set(r.id, r.name);
    for (const r of await all(c.env.DB, `SELECT id, name FROM users WHERE id IN (${marks(part.length)})`, ...part)) names.set(r.id, r.name);
  }
  return c.json(full.map((o) => ({ ...dto(o), restaurantName: names.get(o.row.restaurant_id), customerName: names.get(o.row.customer_id), courierName: o.row.courier_id ? names.get(o.row.courier_id) : null })));
});

admin.post('/orders/:id/cancel', async (c) => {
  const b = parse(z.object({ reason: z.string() }), await body(c));
  return c.json(dto(await transition(c.get('ctx'), c.req.param('id'), 'CANCELLED', 'ADMIN', c.get('user'), { reason: b.reason })), 201);
});

/** Scoate curierul de pe comandă și caută altul. */
admin.post('/orders/:id/unassign', async (c) => {
  const id = c.req.param('id');
  const o = await transition(c.get('ctx'), id, 'READY_FOR_PICKUP', 'ADMIN', c.get('user'), { reason: 'dezasignat de admin' });
  await dispatch(c.get('ctx'), id);
  return c.json(dto(o), 201);
});

/* ---------- curieri, restaurante, aprobări ---------- */
admin.get('/couriers', async (c) => {
  const q = c.req.query('q');
  const rows = await all(c.env.DB,
    `SELECT u.id, u.name, u.phone, u.vehicle, u.is_online AS isOnline, u.approval_status AS approvalStatus,
            (SELECT COUNT(*) FROM orders o WHERE o.courier_id=u.id AND o.status IN ('ASSIGNED','PICKED_UP','DELIVERING')) AS activeOrders
       FROM users u WHERE u.role='COURIER' AND (? IS NULL OR u.name LIKE ? ESCAPE '\\' OR u.phone LIKE ? ESCAPE '\\') ORDER BY u.is_online DESC, u.name`,
    q ?? null, q ? like(q) : null, q ? like(q) : null);
  const pos = new Map((await c.get('ctx').hub.courierPositions()).map((p) => [p.id, p]));
  return c.json(rows.map((r) => ({ ...r, isOnline: r.isOnline === 1, lng: pos.get(r.id)?.lng ?? null, lat: pos.get(r.id)?.lat ?? null })));
});

admin.get('/restaurants', async (c) => {
  const rows = await all(c.env.DB, `SELECT id, name, address, is_open AS isOpen, approval_status AS approvalStatus, commission_percent AS commissionPercent, lat, lng FROM restaurants ORDER BY name`);
  return c.json(rows.map((r) => ({ ...r, isOpen: r.isOpen === 1 })));
});

admin.post('/restaurants', async (c) => {
  const b = parse(z.object({ name: z.string(), address: z.string(), lat: z.number(), lng: z.number(), ownerName: z.string(), ownerPhone: z.string(), ownerPassword: z.string() }), await body(c));
  const rid = uuid(), ts = now();
  const settings = await getSettings(c.env.DB);
  try {
    await c.env.DB.batch([
      stmt(c.env.DB, `INSERT INTO restaurants (id, name, address, lat, lng, approval_status, commission_percent, created_at) VALUES (?,?,?,?,?,'APPROVED',?,?)`, rid, b.name, b.address, b.lat, b.lng, settings.defaultCommissionPercent, ts),
      stmt(c.env.DB, `INSERT INTO users (id, role, name, phone, password_hash, approval_status, restaurant_id, created_at) VALUES (?,'RESTAURANT',?,?,?,'APPROVED',?,?)`, uuid(), b.ownerName, b.ownerPhone, await hashPassword(b.ownerPassword, c.env), rid, ts),
    ]);
  } catch (e) {
    if (/UNIQUE/i.test(String(e))) throw err(409, 'PHONE_TAKEN', 'Telefon deja folosit');
    throw e;
  }
  return c.json({ id: rid }, 201);
});

admin.get('/approvals', async (c) => {
  const restaurants = await all(c.env.DB, `SELECT id, name, address, 'RESTAURANT' AS kind FROM restaurants WHERE approval_status='PENDING'`);
  const couriers = await all(c.env.DB, `SELECT id, name, phone, vehicle, 'COURIER' AS kind FROM users WHERE role='COURIER' AND approval_status='PENDING'`);
  return c.json([...restaurants, ...couriers]);
});

const Approval = z.object({ status: z.enum(['APPROVED', 'REJECTED']) });
admin.post('/restaurants/:id/approval', async (c) => {
  const b = parse(Approval, await body(c));
  if (!(await run(c.env.DB, 'UPDATE restaurants SET approval_status=? WHERE id=?', b.status, c.req.param('id')))) throw notFound('Restaurantul');
  return c.json({ ok: true }, 201);
});
admin.post('/users/:id/approval', async (c) => {
  const b = parse(Approval, await body(c));
  if (!(await run(c.env.DB, 'UPDATE users SET approval_status=? WHERE id=?', b.status, c.req.param('id')))) throw notFound('Utilizatorul');
  return c.json({ ok: true }, 201);
});
admin.patch('/restaurants/:id/commission', async (c) => {
  const b = parse(z.object({ commissionPercent: z.number().min(0).max(100) }), await body(c));
  await run(c.env.DB, 'UPDATE restaurants SET commission_percent=? WHERE id=?', b.commissionPercent, c.req.param('id'));
  return c.json({ ok: true });
});

/* ---------- tarife și vouchere ---------- */
admin.get('/pricing', async (c) => c.json(await getSettings(c.env.DB)));
admin.put('/pricing', async (c) => {
  const b = parse(z.object({
    baseFeeMinor: z.number().int().min(0).optional(), perKmMinor: z.number().int().min(0).optional(), freeKm: z.number().min(0).optional(),
    minOrderMinor: z.number().int().min(0).optional(), serviceFeePercent: z.number().min(0).max(100).optional(),
    defaultCommissionPercent: z.number().min(0).max(100).optional(), courierBaseMinor: z.number().int().min(0).optional(),
    courierPerKmMinor: z.number().int().min(0).optional(), maxDeliveryKm: z.number().min(1).max(30).optional(),
  }), await body(c));
  const col: Record<string, string> = {
    baseFeeMinor: 'base_fee_minor', perKmMinor: 'per_km_minor', freeKm: 'free_km', minOrderMinor: 'min_order_minor', serviceFeePercent: 'service_fee_percent',
    defaultCommissionPercent: 'default_commission_percent', courierBaseMinor: 'courier_base_minor', courierPerKmMinor: 'courier_per_km_minor', maxDeliveryKm: 'max_delivery_km',
  };
  const sets = Object.entries(b).filter(([, v]) => v !== undefined);
  await getSettings(c.env.DB);
  if (sets.length) await run(c.env.DB, `UPDATE pricing_settings SET ${sets.map(([k]) => col[k] + '=?').join(', ')}, updated_at=? WHERE id=1`, ...sets.map(([, v]) => v as number), now());
  return c.json(settingsDto((await first(c.env.DB, 'SELECT * FROM pricing_settings WHERE id=1'))!));
});

admin.get('/vouchers', async (c) => c.json((await all(c.env.DB, 'SELECT * FROM vouchers ORDER BY created_at DESC')).map(voucherDto)));
admin.post('/vouchers', async (c) => {
  const b = parse(z.object({
    code: z.string(), type: z.enum(['PERCENT', 'FIXED']), value: z.number().int().min(1), maxDiscountMinor: z.number().int().optional(),
    minOrderMinor: z.number().int().optional(), maxUses: z.number().int().optional(), restaurantId: z.string().optional(), validTo: z.string().optional(),
  }), await body(c));
  const id = uuid();
  const validTo = b.validTo ? new Date(b.validTo) : null;
  if (validTo && Number.isNaN(validTo.getTime())) throw err(400, 'BAD_DATE', 'Data de expirare invalidă');
  try {
    await run(c.env.DB, `INSERT INTO vouchers (id, code, type, value, max_discount_minor, min_order_minor, max_uses, restaurant_id, valid_to, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      id, b.code.trim().toUpperCase(), b.type, b.value, b.maxDiscountMinor ?? null, b.minOrderMinor ?? 0, b.maxUses ?? null, b.restaurantId ?? null, validTo?.toISOString() ?? null, now());
  } catch (e) {
    if (/UNIQUE/i.test(String(e))) throw err(409, 'CODE_TAKEN', 'Codul există deja');
    throw e;
  }
  return c.json(voucherDto((await first(c.env.DB, 'SELECT * FROM vouchers WHERE id=?', id))!), 201);
});
admin.patch('/vouchers/:id/active', async (c) => {
  const b = await body(c);
  await run(c.env.DB, 'UPDATE vouchers SET is_active=? WHERE id=?', !!b.isActive, c.req.param('id'));
  return c.json({ ok: true });
});

/* ---------- cifrele de sus ---------- */
admin.get('/stats', async (c) => {
  const db = c.env.DB;
  const dayStart = dayStartUtc(localDay(new Date())).toISOString();
  const dayAgo = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const s = await first<any>(db,
    `SELECT COALESCE(SUM(status NOT IN ('DELIVERED','REJECTED','CANCELLED')),0) AS activeOrders,
            COALESCE(SUM(CASE WHEN status='DELIVERED' AND created_at >= ? THEN total_minor END),0) AS revenueTodayMinor,
            COALESCE(CAST(ROUND(AVG(CASE WHEN status='DELIVERED' AND created_at > ? THEN (julianday(delivered_at) - julianday(created_at)) * 1440 END)) AS INTEGER),0) AS avgDeliveryMin
       FROM orders`, dayStart, dayAgo);
  const busy = await first<{ n: number }>(db, `SELECT COUNT(DISTINCT courier_id) AS n FROM orders WHERE status IN ('ASSIGNED','PICKED_UP','DELIVERING')`);
  const online = (await c.get('ctx').hub.courierPositions()).filter((p) => Date.now() - p.seenAt <= 60_000).length;
  return c.json({ ...s, couriersOnline: online, couriersBusy: busy?.n ?? 0 });
});

/* ---------- Actualizări: versiuni, configurare la distanță, comenzi, dispozitive ---------- */
admin.get('/releases', async (c) => c.json(await upd.listReleases(c.env.DB, c.req.query('app') ? appOf(c.req.query('app')!) : undefined)));

/**
 * Încărcarea unui APK/EXE: fișierul vine ca CORP BRUT al cererii (nu multipart), cu datele în adresă și SHA-256 în antetul X-Sha256.
 * Așa nu e nevoie să-l despachetăm în Worker, iar R2 îl primește direct ca flux și îi verifică suma.
 */
admin.post('/releases', async (c) => {
  const q = (k: string) => c.req.query(k) ?? '';
  const m: upd.PublishMeta = {
    app: appOf(q('app')), versionCode: Number(q('versionCode')), versionName: q('versionName') || String(q('versionCode')),
    releaseNotes: q('releaseNotes'), minSupportedVersionCode: Number(q('minSupportedVersionCode') || 0), rolloutPercent: Number(q('rolloutPercent') || 100),
    fileName: q('fileName'),
  };
  if (!m.versionName.trim()) throw err(400, 'BAD_VERSION', 'versionName lipsește');
  return c.json(await upd.publishUpload(c.get('ctx'), m, c.req.header('x-sha256') ?? '', c.req.raw.body, c.get('user').id), 201);
});

/** Publică o versiune al cărei fișier stă în alt loc (de exemplu GitHub Releases). */
admin.post('/releases/external', async (c) => {
  const b = parse(z.object({
    app: z.enum(APP_KINDS), versionCode: z.number().int(), versionName: z.string(), releaseNotes: z.string().optional(),
    minSupportedVersionCode: z.number().int().optional(), rolloutPercent: z.number().int().optional(),
    downloadUrl: z.string(), sha256: z.string(), sizeBytes: z.number().int().min(0), fileName: z.string().optional(),
  }), await body(c));
  const m = { app: b.app, versionCode: b.versionCode, versionName: b.versionName, releaseNotes: b.releaseNotes ?? '', minSupportedVersionCode: b.minSupportedVersionCode ?? 0,
    rolloutPercent: b.rolloutPercent ?? 100, fileName: b.fileName ?? b.downloadUrl.split('/').pop() ?? 'fisier', downloadUrl: b.downloadUrl, sha256: b.sha256, sizeBytes: b.sizeBytes };
  return c.json(await upd.publishExternal(c.get('ctx'), m, c.get('user').id), 201);
});

admin.patch('/releases/:id', async (c) => {
  const b = parse(z.object({ rolloutPercent: z.number().int().min(0).max(100).optional(), minSupportedVersionCode: z.number().int().min(0).optional(), isActive: z.boolean().optional(), releaseNotes: z.string().optional() }), await body(c));
  return c.json(await upd.updateRelease(c.get('ctx'), c.req.param('id'), b));
});
admin.post('/releases/:id/force', async (c) => c.json(await upd.forceRelease(c.get('ctx'), c.req.param('id')), 201));

admin.get('/remote-config/:app', async (c) => c.json(await upd.getConfig(c.env.DB, appOf(c.req.param('app')))));
admin.put('/remote-config/:app', async (c) => {
  const b = await body(c);
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(400, { statusCode: 400, message: ['body: trebuie să fie un obiect'], error: 'Bad Request' });
  return c.json(await upd.setConfig(c.get('ctx'), appOf(c.req.param('app')), b, c.get('user').id));
});

admin.post('/apps/:app/commands', async (c) => {
  const b = parse(z.object({ command: z.enum(APP_COMMANDS), deviceId: z.string().optional() }), await body(c));
  return c.json(await upd.command(c.get('ctx'), appOf(c.req.param('app')), b.command, b.deviceId), 201);
});

admin.get('/devices/distribution', async (c) => c.json(await upd.distribution(c.env.DB)));
admin.get('/devices', async (c) => c.json(await upd.deviceList(c.env.DB, c.req.query('app') ? appOf(c.req.query('app')!) : undefined)));

