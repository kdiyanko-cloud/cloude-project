import { z } from 'zod';
import type { Actor, AuthUser, OrderStatus as S } from './enums';
import { rooms } from './enums';
import { all, first, marks, run, stmt } from './db';
import { err, nestErr, notFound, now, uuid } from './http';
import { haversineMeters } from './geo';
import type { Ctx } from './hubapi';
import { breakdown, checkVoucher } from './pricing';
import { type ItemRow, type OrderRow, type RestaurantRow, type Settings, orderDto, settingsDto, voucherDto } from './rows';
import { assertPrepMinutes, assertTransition } from './state-machine';

export const CreateOrderSchema = z.object({
  restaurantId: z.string().min(1),
  items: z.array(z.object({
    menuItemId: z.string().min(1),
    quantity: z.number().int().min(1).max(50),
    note: z.string().optional(),
  })).min(1),
  dropoffAddress: z.string(),
  dropoffLat: z.number(),
  dropoffLng: z.number(),
  voucherCode: z.string().optional(),
  note: z.string().optional(),
});
export type CreateOrderInput = z.infer<typeof CreateOrderSchema>;

export interface TransitionOptions { reason?: string; prepMinutes?: number; courierId?: string }
export interface FullOrder { row: OrderRow; items: ItemRow[] }
export const dto = (f: FullOrder) => orderDto(f.row, f.items);

/** D1 acceptă cel mult 100 de parametri legați într-o interogare. */
export function chunk<T>(a: T[], n = 90): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n));
  return out;
}

export async function getSettings(db: D1Database): Promise<Settings> {
  let r = await first(db, 'SELECT * FROM pricing_settings WHERE id=1');
  if (!r) {
    await run(db, 'INSERT OR IGNORE INTO pricing_settings (id, updated_at) VALUES (1, ?)', now());
    r = await first(db, 'SELECT * FROM pricing_settings WHERE id=1');
  }
  return settingsDto(r!);
}

export async function itemsByOrder(db: D1Database, orderIds: string[]): Promise<Map<string, ItemRow[]>> {
  const map = new Map<string, ItemRow[]>();
  for (const part of chunk(orderIds)) {
    const rows = await all<ItemRow>(db, `SELECT * FROM order_items WHERE order_id IN (${marks(part.length)})`, ...part);
    for (const r of rows) (map.get(r.order_id) ?? map.set(r.order_id, []).get(r.order_id)!).push(r);
  }
  return map;
}

export async function withItems(db: D1Database, rows: OrderRow[]): Promise<FullOrder[]> {
  const m = await itemsByOrder(db, rows.map((r) => r.id));
  return rows.map((row) => ({ row, items: m.get(row.id) ?? [] }));
}

export async function loadFull(db: D1Database, id: string): Promise<FullOrder | null> {
  const row = await first<OrderRow>(db, 'SELECT * FROM orders WHERE id=?', id);
  if (!row) return null;
  return { row, items: await all<ItemRow>(db, 'SELECT * FROM order_items WHERE order_id=?', id) };
}

export async function findOne(db: D1Database, id: string): Promise<FullOrder> {
  const o = await loadFull(db, id);
  if (!o) throw notFound('Comanda');
  return o;
}

/** Creează comanda. Prețurile se iau din baza de date; tot ce vine din client în afară de produse/cantități e ignorat. */
export async function createOrder(ctx: Ctx, customer: AuthUser, input: CreateOrderInput): Promise<FullOrder> {
  const { db } = ctx;
  const restaurant = await first<RestaurantRow>(db, 'SELECT * FROM restaurants WHERE id=?', input.restaurantId);
  if (!restaurant || restaurant.approval_status !== 'APPROVED') throw notFound('Restaurantul');
  if (!restaurant.is_open) throw err(400, 'RESTAURANT_CLOSED', 'Restaurantul este închis');

  const ids = [...new Set(input.items.map((i) => i.menuItemId))];
  const menu = ids.length > 90 ? [] : await all<any>(db, `SELECT * FROM menu_items WHERE restaurant_id=? AND id IN (${marks(ids.length)})`, restaurant.id, ...ids);
  const byId = new Map(menu.map((x) => [x.id as string, x]));
  const lines: { id: string; mi: any; quantity: number; note: string | null }[] = [];
  let subtotal = 0;
  for (const it of input.items) {
    const mi = byId.get(it.menuItemId);
    if (!mi) throw err(400, 'ITEM_NOT_FOUND', 'Produs inexistent la acest restaurant');
    if (!mi.is_available) throw err(400, 'ITEM_UNAVAILABLE', `${mi.name} nu mai este disponibil`);
    subtotal += mi.price_minor * it.quantity;
    lines.push({ id: uuid(), mi, quantity: it.quantity, note: it.note ?? null });
  }

  const settings = await getSettings(db);
  if (subtotal < settings.minOrderMinor) throw err(400, 'BELOW_MIN_ORDER', 'Sub valoarea minimă a comenzii');

  const distance = Math.round(haversineMeters(restaurant.lat, restaurant.lng, input.dropoffLat, input.dropoffLng));
  if (distance > settings.maxDeliveryKm * 1000) throw err(400, 'OUT_OF_ZONE', 'Adresa este în afara zonei de livrare');

  let discount = 0;
  let code: string | null = null;
  let voucherId: string | null = null;
  if (input.voucherCode) {
    const vr = await first(db, 'SELECT * FROM vouchers WHERE code=?', input.voucherCode.trim().toUpperCase());
    const v = vr ? voucherDto(vr) : null;
    const chk = checkVoucher(v, subtotal, restaurant.id);
    if (!chk.ok) throw err(400, chk.reason!, 'Voucher invalid');
    discount = chk.discountMinor; code = v!.code; voucherId = v!.id;
  }

  const p = breakdown(settings, subtotal, distance, discount);
  const orderId = uuid();
  const ts = now();
  for (let attempt = 0; ; attempt++) {
    const stmts = [
      stmt(db,
        `INSERT INTO orders (id, short_code, restaurant_id, customer_id, status, subtotal_minor, delivery_fee_minor, service_fee_minor, discount_minor, total_minor,
           voucher_code, customer_note, dropoff_address, dropoff_lat, dropoff_lng, distance_meters, created_at, updated_at)
         VALUES (?, (SELECT COALESCE(MAX(short_code), 1000) + 1 FROM orders), ?, ?, 'CREATED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        orderId, restaurant.id, customer.id, p.subtotalMinor, p.deliveryFeeMinor, p.serviceFeeMinor, p.discountMinor, p.totalMinor,
        code, input.note ?? null, input.dropoffAddress, input.dropoffLat, input.dropoffLng, distance, ts, ts),
      ...lines.map((l) => stmt(db,
        'INSERT INTO order_items (id, order_id, menu_item_id, name_snapshot, unit_price_minor, quantity, note) VALUES (?,?,?,?,?,?,?)',
        l.id, orderId, l.mi.id, l.mi.name, l.mi.price_minor, l.quantity, l.note)),
      stmt(db, `INSERT INTO order_status_history (id, order_id, from_status, to_status, actor, actor_id, created_at) VALUES (?,?,NULL,'CREATED','CUSTOMER',?,?)`, uuid(), orderId, customer.id, ts),
    ];
    if (voucherId) stmts.push(stmt(db, 'UPDATE vouchers SET used_count = used_count + 1 WHERE id=?', voucherId));
    try { await db.batch(stmts); break; } catch (e) {
      // Două comenzi simultane pot alege același cod scurt; a doua reîncearcă.
      if (attempt < 3 && /short_code/i.test(String(e))) continue;
      throw e;
    }
  }

  const full = await findOne(db, orderId);
  const d = dto(full);
  await ctx.hub.emit([rooms.restaurant(full.row.restaurant_id), rooms.admins], 'order.created', d);
  await ctx.hub.emit(rooms.customer(full.row.customer_id), 'order.updated', { ...d, previousStatus: null });
  return full;
}

function assertOwnership(o: OrderRow, actor: Actor, u: AuthUser | null) {
  if (actor === 'SYSTEM' || actor === 'ADMIN') return;
  if (!u) throw nestErr(403, 'Forbidden');
  const no = () => err(403, 'NOT_YOUR_ORDER', 'Nu este comanda ta');
  if (actor === 'RESTAURANT' && o.restaurant_id !== u.restaurantId) throw no();
  if (actor === 'COURIER' && o.courier_id !== u.id) throw no();
  if (actor === 'CUSTOMER' && o.customer_id !== u.id) throw no();
}

/**
 * Singura cale prin care se schimbă starea unei comenzi.
 * D1 nu are blocări pe rând, deci folosim concurență optimistă: UPDATE ... WHERE version = <cea citită>.
 * Dacă altcineva a schimbat comanda între timp, UPDATE-ul nu atinge nimic, recitim și validăm din nou
 * (de obicei rezultatul e un 409 curat). Istoricul și livrările se scriu în același lot atomic.
 */
export async function transition(ctx: Ctx, orderId: string, to: S, actor: Actor, actorUser: AuthUser | null, opts: TransitionOptions = {}): Promise<FullOrder> {
  const { db } = ctx;
  let result!: FullOrder;
  let previous!: S;
  for (let attempt = 0; ; attempt++) {
    const cur = await loadFull(db, orderId);
    if (!cur) throw notFound('Comanda');
    const o = cur.row;
    assertOwnership(o, actor, actorUser);
    assertTransition(o.status, to, actor, opts.reason);
    if (o.status === 'CREATED' && to === 'ACCEPTED') assertPrepMinutes(opts.prepMinutes);

    const prev = o.status;
    const ts = now();
    const n = { ...o, status: to };
    if (to === 'ACCEPTED') { n.prep_minutes = opts.prepMinutes!; n.accepted_at = ts; }
    if (to === 'REJECTED') n.reject_reason = opts.reason!.trim();
    if (to === 'CANCELLED') n.cancel_reason = opts.reason?.trim() ?? null;
    if (to === 'READY_FOR_PICKUP') n.ready_at = ts;
    if (to === 'ASSIGNED' && opts.courierId) n.courier_id = opts.courierId;
    if (to === 'READY_FOR_PICKUP' && prev === 'ASSIGNED') n.courier_id = null;
    if (to === 'PICKED_UP') n.picked_up_at = ts;
    if (to === 'DELIVERED') n.delivered_at = ts;

    const newVersion = o.version + 1;
    const ours = 'EXISTS (SELECT 1 FROM orders WHERE id=? AND version=?)';
    const stmts = [
      stmt(db,
        `UPDATE orders SET status=?, prep_minutes=?, accepted_at=?, reject_reason=?, cancel_reason=?, ready_at=?, courier_id=?, picked_up_at=?, delivered_at=?, updated_at=?, version=version+1
          WHERE id=? AND version=?`,
        n.status, n.prep_minutes, n.accepted_at, n.reject_reason, n.cancel_reason, n.ready_at, n.courier_id, n.picked_up_at, n.delivered_at, ts, orderId, o.version),
      // changes() = câte rânduri a modificat UPDATE-ul de mai sus: 1 doar dacă tranziția a reușit.
      stmt(db,
        `INSERT INTO order_status_history (id, order_id, from_status, to_status, actor, actor_id, reason, created_at)
         SELECT ?,?,?,?,?,?,?,? WHERE changes() = 1`,
        uuid(), orderId, prev, to, actor, actorUser?.id ?? null, opts.reason ?? null, ts),
    ];
    if (to === 'PICKED_UP') stmts.push(stmt(db, `UPDATE deliveries SET status='PICKED_UP' WHERE order_id=? AND status='ACCEPTED' AND ${ours}`, orderId, orderId, newVersion));
    if (to === 'DELIVERED') stmts.push(stmt(db, `UPDATE deliveries SET status='DELIVERED', completed_at=? WHERE order_id=? AND status='PICKED_UP' AND ${ours}`, ts, orderId, orderId, newVersion));
    if (to === 'CANCELLED' || to === 'REJECTED') stmts.push(stmt(db, `UPDATE deliveries SET status='CANCELLED' WHERE order_id=? AND status IN ('OFFERED','ACCEPTED','PICKED_UP') AND ${ours}`, orderId, orderId, newVersion));

    const res = await db.batch(stmts);
    if ((res[0].meta.changes ?? 0) === 1) {
      result = (await loadFull(db, orderId))!;
      previous = prev;
      break;
    }
    if (attempt >= 3) throw err(409, 'CONCURRENT_UPDATE', 'Comanda a fost modificată în același timp. Încearcă din nou.');
  }

  await publish(ctx, result, previous);

  // Pașii automați ai sistemului.
  if (to === 'ACCEPTED') return transition(ctx, orderId, 'PREPARING', 'SYSTEM', null);
  if (to === 'PICKED_UP') return transition(ctx, orderId, 'DELIVERING', 'SYSTEM', null);
  return result;
}

export async function publish(ctx: Ctx, o: FullOrder, previous: S | null) {
  const msg = { ...dto(o), previousStatus: previous };
  const to = [rooms.restaurant(o.row.restaurant_id), rooms.customer(o.row.customer_id), rooms.admins];
  if (o.row.courier_id) to.push(rooms.courier(o.row.courier_id));
  await ctx.hub.emit(to, 'order.updated', msg);
}

