import { Hono } from 'hono';
import { z } from 'zod';
import { all, first, run } from '../db';
import { err, parse, uuid } from '../http';
import { dto, transition, withItems } from '../orders';
import { onReady, dispatch } from '../dispatch';
import { type OrderRow, menuItemDto } from '../rows';
import { dayStartUtc, localDay } from '../time';
import { type AppEnv, body, requireAuth, withCtx } from './middleware';

const ACTIVE = ['CREATED', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'ASSIGNED', 'PICKED_UP', 'DELIVERING'];

/** Dispeceratul nu trebuie să strice răspunsul către restaurant: dacă pică, alarma hub-ului reîncearcă. */
async function safely(ctx: { hub: { kick(): Promise<void> } }, f: () => Promise<void>) {
  try { await f(); } catch (e) { console.error('dispecerat: ' + e); await ctx.hub.kick().catch(() => undefined); }
}

export const restaurant = new Hono<AppEnv>();
restaurant.use('*', withCtx, requireAuth('RESTAURANT'));

/** Toate rutele sunt limitate la restaurantul din token. */
const rid = (c: { get(k: 'user'): { restaurantId: string | null } }): string => {
  const r = c.get('user').restaurantId;
  if (!r) throw err(403, 'NO_RESTAURANT', 'Contul nu e legat de un restaurant');
  return r;
};

restaurant.get('/orders', async (c) => {
  const r = rid(c);
  const marks = ACTIVE.map(() => '?').join(',');
  const rows = c.req.query('scope') === 'history'
    ? await all<OrderRow>(c.env.DB, `SELECT * FROM orders WHERE restaurant_id=? AND status NOT IN (${marks}) ORDER BY created_at DESC LIMIT 100`, r, ...ACTIVE)
    : await all<OrderRow>(c.env.DB, `SELECT * FROM orders WHERE restaurant_id=? AND status IN (${marks}) ORDER BY created_at ASC`, r, ...ACTIVE);
  return c.json((await withItems(c.env.DB, rows)).map(dto));
});

restaurant.post('/orders/:id/accept', async (c) => {
  const b = parse(z.object({ prepMinutes: z.number().int() }), await body(c));
  const id = c.req.param('id');
  const o = await transition(c.get('ctx'), id, 'ACCEPTED', 'RESTAURANT', c.get('user'), { prepMinutes: b.prepMinutes });
  await safely(c.get('ctx'), () => dispatch(c.get('ctx'), id)); // caută curier în paralel cu prepararea
  return c.json(dto(o), 201);
});

restaurant.post('/orders/:id/reject', async (c) => {
  const b = parse(z.object({ reason: z.string() }), await body(c));
  return c.json(dto(await transition(c.get('ctx'), c.req.param('id'), 'REJECTED', 'RESTAURANT', c.get('user'), { reason: b.reason })), 201);
});

restaurant.post('/orders/:id/ready', async (c) => {
  const id = c.req.param('id');
  await transition(c.get('ctx'), id, 'READY_FOR_PICKUP', 'RESTAURANT', c.get('user'));
  await safely(c.get('ctx'), () => onReady(c.get('ctx'), id));
  const { findOne } = await import('../orders');
  return c.json(dto(await findOne(c.env.DB, id)), 201);
});

restaurant.get('/menu', async (c) => {
  const rows = await all(c.env.DB, 'SELECT * FROM menu_items WHERE restaurant_id=? ORDER BY category ASC, name ASC', rid(c));
  return c.json(rows.map(menuItemDto));
});

restaurant.post('/menu', async (c) => {
  const b = parse(z.object({ name: z.string(), description: z.string().optional(), priceMinor: z.number().int().min(1), category: z.string().optional() }), await body(c));
  const id = uuid();
  await run(c.env.DB, 'INSERT INTO menu_items (id, restaurant_id, name, description, price_minor, category) VALUES (?,?,?,?,?,?)', id, rid(c), b.name, b.description ?? '', b.priceMinor, b.category ?? 'Altele');
  return c.json(menuItemDto((await first(c.env.DB, 'SELECT * FROM menu_items WHERE id=?', id))!), 201);
});

/** Activare / dezactivare rapidă a unui produs (stoc epuizat). Verifică că produsul e al acestui restaurant. */
restaurant.patch('/menu/:itemId/availability', async (c) => {
  const b = parse(z.object({ isAvailable: z.boolean() }), await body(c));
  const n = await run(c.env.DB, 'UPDATE menu_items SET is_available=? WHERE id=? AND restaurant_id=?', b.isAvailable, c.req.param('itemId'), rid(c));
  if (!n) throw err(403, 'NOT_YOUR_ITEM', 'Produsul nu aparține restaurantului');
  return c.json({ ok: true });
});

restaurant.put('/open', async (c) => {
  const b = parse(z.object({ isOpen: z.boolean() }), await body(c));
  await run(c.env.DB, 'UPDATE restaurants SET is_open=? WHERE id=?', b.isOpen, rid(c));
  return c.json({ isOpen: b.isOpen });
});

/** Sumarul zilei curente (fusul României). */
restaurant.get('/summary/today', async (c) => {
  const since = dayStartUtc(localDay(new Date())).toISOString();
  const r = rid(c);
  const row = await first<any>(c.env.DB,
    `SELECT COALESCE(SUM(status='DELIVERED'),0) AS delivered,
            COALESCE(SUM(status IN ('REJECTED','CANCELLED')),0) AS rejected,
            COALESCE(SUM(CASE WHEN status='DELIVERED' THEN subtotal_minor END),0) AS salesMinor,
            COALESCE(CAST(ROUND(AVG(CASE WHEN status='DELIVERED' THEN subtotal_minor END)) AS INTEGER),0) AS avgOrderMinor
       FROM orders WHERE restaurant_id=? AND created_at >= ?`, r, since);
  const top = await all(c.env.DB,
    `SELECT oi.name_snapshot AS name, SUM(oi.quantity) AS qty FROM order_items oi JOIN orders o ON o.id=oi.order_id
      WHERE o.restaurant_id=? AND o.status='DELIVERED' AND o.created_at >= ? GROUP BY oi.name_snapshot ORDER BY qty DESC LIMIT 5`, r, since);
  return c.json({ ...row, topItems: top });
});
