import { Hono } from 'hono';
import { z } from 'zod';
import { all, first } from '../db';
import { err, notFound, parse } from '../http';
import { haversineMeters } from '../geo';
import { CreateOrderSchema, createOrder, dto, findOne, getSettings, transition, withItems } from '../orders';
import { breakdown, checkVoucher, deliveryFee } from '../pricing';
import { type OrderRow, menuItemDto, voucherDto } from '../rows';
import { type AppEnv, body, requireAuth, withCtx } from './middleware';

export const customer = new Hono<AppEnv>();
customer.use('*', withCtx, requireAuth('CUSTOMER'));

/** Restaurante din zona de livrare, cele deschise și cele mai apropiate primele. */
customer.get('/restaurants', async (c) => {
  const la = Number(c.req.query('lat')), ln = Number(c.req.query('lng'));
  if (!c.req.query('lat') || !c.req.query('lng') || !Number.isFinite(la) || !Number.isFinite(ln)) return c.json([]);
  const settings = await getSettings(c.env.DB);
  const rows = await all(c.env.DB, `SELECT id, name, address, is_open, image_url, lat, lng FROM restaurants WHERE approval_status='APPROVED'`);
  const out = rows
    .map((r) => ({ r, d: haversineMeters(la, ln, r.lat, r.lng) }))
    .filter((x) => x.d <= settings.maxDeliveryKm * 1000)
    .sort((a, b) => (b.r.is_open - a.r.is_open) || (a.d - b.d))
    .slice(0, 100)
    .map(({ r, d }) => ({ id: r.id, name: r.name, address: r.address, isOpen: r.is_open === 1, imageUrl: r.image_url, distance: d, distanceMeters: Math.round(d), deliveryFeeMinor: deliveryFee(settings, d) }));
  return c.json(out);
});

customer.get('/restaurants/:id/menu', async (c) => {
  const rows = await all(c.env.DB, 'SELECT * FROM menu_items WHERE restaurant_id=? ORDER BY category ASC, name ASC', c.req.param('id'));
  return c.json(rows.map(menuItemDto));
});

/** Previzualizare preț: același calcul ca la comandă, ca totalul afișat să fie cel facturat. */
customer.post('/orders/quote', async (c) => {
  const b = parse(CreateOrderSchema, await body(c));
  const db = c.env.DB;
  const settings = await getSettings(db);
  const restaurant = await first<{ lat: number; lng: number }>(db, 'SELECT lat, lng FROM restaurants WHERE id=?', b.restaurantId);
  if (!restaurant) throw notFound('Restaurantul');
  const ids = [...new Set(b.items.map((i) => i.menuItemId))];
  const menu = ids.length > 90 ? [] : await all<{ id: string; price_minor: number }>(db, `SELECT id, price_minor FROM menu_items WHERE restaurant_id=? AND id IN (${ids.map(() => '?').join(',')})`, b.restaurantId, ...ids);
  const price = new Map(menu.map((m) => [m.id, m.price_minor]));
  const subtotal = b.items.reduce((s, i) => s + (price.get(i.menuItemId) ?? 0) * i.quantity, 0);
  const distance = Math.round(haversineMeters(restaurant.lat, restaurant.lng, b.dropoffLat, b.dropoffLng));
  let discount = 0;
  let voucherError: string | null = null;
  if (b.voucherCode) {
    const vr = await first(db, 'SELECT * FROM vouchers WHERE code=?', b.voucherCode.trim().toUpperCase());
    const chk = checkVoucher(vr ? voucherDto(vr) : null, subtotal, b.restaurantId);
    if (chk.ok) discount = chk.discountMinor; else voucherError = chk.reason ?? null;
  }
  return c.json({ ...breakdown(settings, subtotal, distance, discount), voucherError }, 201);
});

customer.post('/orders', async (c) => {
  const b = parse(CreateOrderSchema, await body(c));
  return c.json(dto(await createOrder(c.get('ctx'), c.get('user'), b)), 201);
});

customer.get('/orders', async (c) => {
  const rows = await all<OrderRow>(c.env.DB, 'SELECT * FROM orders WHERE customer_id=? ORDER BY created_at DESC LIMIT 50', c.get('user').id);
  return c.json((await withItems(c.env.DB, rows)).map(dto));
});

customer.get('/orders/:id', async (c) => {
  const o = await findOne(c.env.DB, c.req.param('id'));
  if (o.row.customer_id !== c.get('user').id) throw err(403, 'NOT_YOUR_ORDER', 'Nu este comanda ta');
  return c.json(dto(o));
});

customer.post('/orders/:id/cancel', async (c) => {
  const b = parse(z.object({ reason: z.string().optional() }), await body(c));
  return c.json(dto(await transition(c.get('ctx'), c.req.param('id'), 'CANCELLED', 'CUSTOMER', c.get('user'), { reason: b.reason })), 201);
});
