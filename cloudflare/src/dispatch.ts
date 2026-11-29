import type { AuthUser, OrderStatus as S } from './enums';
import { rooms } from './enums';
import { all, first, run } from './db';
import { err, now, uuid } from './http';
import type { Ctx } from './hubapi';
import { type FullOrder, findOne, getSettings, publish, transition } from './orders';
import { courierEarning } from './pricing';
import type { DeliveryRow, RestaurantRow } from './rows';

const OFFER_SECONDS = 30;
const SEARCH_RADIUS_M = 3000;

/**
 * Dispeceratul: caută curieri conectați în apropiere, oferă comanda pe rând, fiecare are 30 s să răspundă.
 * Refuz sau expirare duc la următorul curier. Expirarea e verificată de alarma hub-ului (vezi hub.ts).
 */
export async function dispatch(ctx: Ctx, orderId: string): Promise<void> {
  const { db } = ctx;
  const order = await findOne(db, orderId);
  const o = order.row;
  if (!['PREPARING', 'READY_FOR_PICKUP'].includes(o.status) || o.courier_id) return;

  const open = await first<DeliveryRow>(db, `SELECT * FROM deliveries WHERE order_id=? AND status='OFFERED'`, orderId);
  if (open) {
    if (open.expires_at > now()) return; // există deja o ofertă activă
    await expireDelivery(ctx, open.id, false);
  }

  const restaurant = await first<RestaurantRow>(db, 'SELECT * FROM restaurants WHERE id=?', o.restaurant_id);
  if (!restaurant) return;
  const tried = new Set((await all<{ courier_id: string }>(db, 'SELECT courier_id FROM deliveries WHERE order_id=?', orderId)).map((d) => d.courier_id));
  const candidates = (await ctx.hub.nearbyCouriers(restaurant.lat, restaurant.lng, SEARCH_RADIUS_M, 10)).filter((c) => !tried.has(c.id));
  for (const c of candidates) {
    // Sar peste curierii cu două curse active.
    const busy = await first<{ n: number }>(db, `SELECT COUNT(*) AS n FROM deliveries WHERE courier_id=? AND status IN ('ACCEPTED','PICKED_UP')`, c.id);
    if ((busy?.n ?? 0) >= 2) continue;
    await offerTo(ctx, order, restaurant, c.id, c.distanceM);
    return;
  }
}

async function offerTo(ctx: Ctx, order: FullOrder, restaurant: RestaurantRow, courierId: string, pickupM: number) {
  const { db } = ctx;
  const settings = await getSettings(db);
  const o = order.row;
  const dropoffM = o.distance_meters;
  const id = uuid();
  const offeredAt = now();
  const expiresAt = new Date(Date.now() + OFFER_SECONDS * 1000).toISOString();
  const earning = courierEarning(settings, pickupM, dropoffM);
  await run(db,
    `INSERT INTO deliveries (id, order_id, courier_id, status, offered_at, expires_at, pickup_distance_meters, dropoff_distance_meters, courier_earning_minor)
     VALUES (?,?,?,'OFFERED',?,?,?,?,?)`, id, o.id, courierId, offeredAt, expiresAt, pickupM, dropoffM, earning);
  await ctx.hub.emit(rooms.courier(courierId), 'offer.new', {
    deliveryId: id,
    orderId: o.id,
    shortCode: o.short_code,
    restaurantName: restaurant.name,
    pickupAddress: restaurant.address,
    pickupLat: restaurant.lat,
    pickupLng: restaurant.lng,
    dropoffAddress: o.dropoff_address,
    dropoffLat: o.dropoff_lat,
    dropoffLng: o.dropoff_lng,
    pickupDistanceMeters: pickupM,
    dropoffDistanceMeters: dropoffM,
    itemCount: order.items.reduce((n, i) => n + i.quantity, 0),
    earningMinor: earning,
    expiresAt,
  });
  await ctx.hub.kick(); // alarma verifică expirarea ofertei
}

/** Marchează oferta expirată; `next` = caută imediat alt curier. */
export async function expireDelivery(ctx: Ctx, deliveryId: string, next = true): Promise<void> {
  const changed = await run(ctx.db, `UPDATE deliveries SET status='EXPIRED', responded_at=? WHERE id=? AND status='OFFERED'`, now(), deliveryId);
  if (!changed) return;
  const d = await first<DeliveryRow>(ctx.db, 'SELECT * FROM deliveries WHERE id=?', deliveryId);
  if (!d) return;
  await ctx.hub.emit(rooms.courier(d.courier_id), 'offer.expired', { deliveryId });
  if (next) await dispatch(ctx, d.order_id);
}

export async function decline(ctx: Ctx, courier: AuthUser, deliveryId: string): Promise<void> {
  const changed = await run(ctx.db, `UPDATE deliveries SET status='DECLINED', responded_at=? WHERE id=? AND courier_id=? AND status='OFFERED'`, now(), deliveryId, courier.id);
  if (!changed) return;
  const d = await first<DeliveryRow>(ctx.db, 'SELECT * FROM deliveries WHERE id=?', deliveryId);
  if (d) await dispatch(ctx, d.order_id);
}

/** Acceptarea e atomică: UPDATE condiționat pe starea OFFERED și pe expirare, deci doar o acceptare reușește. */
export async function accept(ctx: Ctx, courier: AuthUser, deliveryId: string): Promise<FullOrder> {
  const { db } = ctx;
  const notAvailable = () => err(409, 'OFFER_NOT_AVAILABLE', 'Oferta a expirat sau a fost preluată');
  let changed = 0;
  try {
    changed = await run(db, `UPDATE deliveries SET status='ACCEPTED', responded_at=? WHERE id=? AND courier_id=? AND status='OFFERED' AND expires_at > ?`, now(), deliveryId, courier.id, now());
  } catch { throw notAvailable(); } // indexul unic: comanda are deja o livrare activă
  if (!changed) throw notAvailable();

  const d = (await first<DeliveryRow>(db, 'SELECT * FROM deliveries WHERE id=?', deliveryId))!;
  // Dacă mâncarea e deja gata, comanda devine ASSIGNED acum; altfel curierul e doar legat de ea și ASSIGNED vine la „gata”.
  await run(db, 'UPDATE orders SET courier_id=? WHERE id=?', courier.id, d.order_id);
  let order = await findOne(db, d.order_id);
  if (order.row.status === 'READY_FOR_PICKUP') order = await transition(ctx, order.row.id, 'ASSIGNED', 'SYSTEM', null, { courierId: courier.id });
  else await publish(ctx, order, order.row.status);
  return order;
}

/** Apelat când restaurantul marchează „gata”: dacă are deja curier acceptat, trece direct în ASSIGNED. */
export async function onReady(ctx: Ctx, orderId: string): Promise<void> {
  const o = (await findOne(ctx.db, orderId)).row;
  if (o.courier_id && o.status === 'READY_FOR_PICKUP') await transition(ctx, orderId, 'ASSIGNED', 'SYSTEM', null, { courierId: o.courier_id });
  else if (!o.courier_id) await dispatch(ctx, orderId);
}

/**
 * Rulează din alarma hub-ului: expiră ofertele depășite și reia dispeceratul pentru comenzile fără curier.
 * Întoarce momentul (ms) la care trebuie să ruleze din nou, sau null dacă nu mai e nimic de urmărit.
 */
export async function sweep(ctx: Ctx, retryMs = 15_000): Promise<number | null> {
  const { db } = ctx;
  const expired = await all<DeliveryRow>(db, `SELECT * FROM deliveries WHERE status='OFFERED' AND expires_at <= ?`, now());
  for (const d of expired) await expireDelivery(ctx, d.id);

  const waiting = await all<{ id: string }>(db, `SELECT id FROM orders WHERE status IN ('PREPARING','READY_FOR_PICKUP') AND courier_id IS NULL`);
  for (const w of waiting) await dispatch(ctx, w.id);

  let next: number | null = null;
  const offer = await first<{ m: string | null }>(db, `SELECT MIN(expires_at) AS m FROM deliveries WHERE status='OFFERED'`);
  if (offer?.m) next = Date.parse(offer.m) + 500;
  const stuck = await first<{ n: number }>(db,
    `SELECT COUNT(*) AS n FROM orders o WHERE o.status IN ('PREPARING','READY_FOR_PICKUP') AND o.courier_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.order_id=o.id AND d.status='OFFERED')`);
  if ((stuck?.n ?? 0) > 0) next = Math.min(next ?? Infinity, Date.now() + retryMs);
  return next;
}

