import { Hono } from 'hono';
import { z } from 'zod';
import { all, run } from '../db';
import { accept, decline } from '../dispatch';
import { rooms } from '../enums';
import { chunk, dto, transition, withItems } from '../orders';
import { type DeliveryRow, type OrderRow, deliveryDto } from '../rows';
import { addDays, dayStartUtc, localDay } from '../time';
import { now, parse } from '../http';
import { type AppEnv, body, requireAuth, withCtx } from './middleware';

export const courier = new Hono<AppEnv>();
courier.use('*', withCtx, requireAuth('COURIER'));

courier.put('/online', async (c) => {
  const b = parse(z.object({ online: z.boolean() }), await body(c));
  const u = c.get('user');
  await run(c.env.DB, 'UPDATE users SET is_online=? WHERE id=?', b.online, u.id);
  await c.get('ctx').hub.emit(rooms.admins, 'courier.presence', { courierId: u.id, online: b.online });
  return c.json({ online: b.online });
});

/** Comenzile active ale curierului (pentru reconectare: ecranul se reface din răspuns, nu din evenimente pierdute). */
courier.get('/orders/active', async (c) => {
  const rows = await all<OrderRow>(c.env.DB,
    `SELECT * FROM orders WHERE courier_id=? AND status IN ('PREPARING','READY_FOR_PICKUP','ASSIGNED','PICKED_UP','DELIVERING') ORDER BY created_at ASC`, c.get('user').id);
  const full = await withItems(c.env.DB, rows);
  // Curierul are nevoie de numele și locația restaurantului ca să navigheze, chiar dacă a pierdut oferta inițială.
  const ids = [...new Set(rows.map((o) => o.restaurant_id))];
  const byId = new Map<string, any>();
  for (const part of chunk(ids)) for (const r of await all(c.env.DB, `SELECT id, name, address, lat, lng FROM restaurants WHERE id IN (${part.map(() => '?').join(',')})`, ...part)) byId.set(r.id, r);
  return c.json(full.map((o) => {
    const r = byId.get(o.row.restaurant_id);
    return { ...dto(o), restaurantName: r?.name, pickupAddress: r?.address, pickupLat: r?.lat, pickupLng: r?.lng };
  }));
});

/** Oferta în așteptare, dacă există, ca să apară și după o reconectare. */
courier.get('/offers/pending', async (c) => {
  const rows = await all<DeliveryRow>(c.env.DB, `SELECT * FROM deliveries WHERE courier_id=? AND status='OFFERED' AND expires_at > ?`, c.get('user').id, now());
  return c.json(rows.map(deliveryDto));
});

courier.post('/offers/:deliveryId/accept', async (c) => c.json(dto(await accept(c.get('ctx'), c.get('user'), c.req.param('deliveryId'))), 201));

courier.post('/offers/:deliveryId/decline', async (c) => {
  await decline(c.get('ctx'), c.get('user'), c.req.param('deliveryId'));
  return c.json({ ok: true }, 201);
});

courier.post('/orders/:id/picked-up', async (c) => c.json(dto(await transition(c.get('ctx'), c.req.param('id'), 'PICKED_UP', 'COURIER', c.get('user'))), 201));
courier.post('/orders/:id/delivered', async (c) => c.json(dto(await transition(c.get('ctx'), c.req.param('id'), 'DELIVERED', 'COURIER', c.get('user'))), 201));

courier.get('/history', async (c) => {
  const rows = await all(c.env.DB,
    `SELECT d.id AS id, o.short_code AS shortCode, r.name AS restaurantName, d.completed_at AS completedAt,
            (d.pickup_distance_meters + d.dropoff_distance_meters) AS distanceMeters, d.courier_earning_minor AS earningMinor, d.tip_minor AS tipMinor
       FROM deliveries d JOIN orders o ON o.id=d.order_id JOIN restaurants r ON r.id=o.restaurant_id
      WHERE d.courier_id=? AND d.status='DELIVERED' ORDER BY d.completed_at DESC LIMIT 100`, c.get('user').id);
  return c.json(rows);
});

/** Câștiguri pe ultimele 7 zile + azi (zile după ora României). */
courier.get('/earnings', async (c) => {
  const today = localDay(new Date());
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  const since = dayStartUtc(days[0]).toISOString();
  const rows = await all<{ completed_at: string; courier_earning_minor: number; tip_minor: number }>(c.env.DB,
    `SELECT completed_at, courier_earning_minor, tip_minor FROM deliveries WHERE courier_id=? AND status='DELIVERED' AND completed_at >= ?`, c.get('user').id, since);
  const agg = new Map(days.map((d) => [d, { earnedMinor: 0, trips: 0 }]));
  for (const r of rows) {
    const a = agg.get(localDay(new Date(r.completed_at)));
    if (a) { a.earnedMinor += r.courier_earning_minor + r.tip_minor; a.trips += 1; }
  }
  const list = days.map((day) => ({ day, ...agg.get(day)! }));
  const last = list[list.length - 1];
  return c.json({
    days: list,
    weekTotalMinor: list.reduce((s, d) => s + d.earnedMinor, 0),
    weekTrips: list.reduce((s, d) => s + d.trips, 0),
    todayMinor: last.earnedMinor,
    todayTrips: last.trips,
  });
});

