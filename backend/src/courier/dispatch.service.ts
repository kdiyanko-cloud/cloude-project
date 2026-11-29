import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { DeliveryStatus, OrderStatus as S, Role } from '../common/enums';
import { Delivery, Order, Restaurant } from '../database/entities';
import { RedisService } from '../redis/redis.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { rooms } from '../realtime/events';
import { OrdersService, orderDto } from '../orders/orders.service';
import { PricingService } from '../orders/pricing.service';
import { haversineMeters } from '../common/geo';
import { AuthUser } from '../common/roles.decorator';

const OFFER_SECONDS = 30;
const SEARCH_RADIUS_M = 3000;

/**
 * Dispeceratul: caută curieri online în apropiere (Redis GEOSEARCH), oferă comanda pe rând,
 * fiecare are 30 s să răspundă. Refuz sau expirare duc la următorul curier.
 */
@Injectable()
export class DispatchService implements OnModuleInit {
  private readonly log = new Logger('Dispatch');
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly redis: RedisService,
    private readonly rt: RealtimeGateway,
    private readonly orders: OrdersService,
    private readonly pricing: PricingService,
  ) {}

  onModuleInit() {
    // Reia dispeceratul pentru comenzile rămase fără curier după o repornire; verificare la 20 s.
    setInterval(() => void this.sweep(), 20_000).unref();
  }

  /** Apelat după ce restaurantul a acceptat comanda (stare PREPARING) și din sweep. */
  async dispatch(orderId: string): Promise<void> {
    const order = await this.orders.findOne(orderId);
    if (![S.PREPARING, S.READY_FOR_PICKUP].includes(order.status) || order.courierId) return;

    const open = await this.ds.manager.findOne(Delivery, { where: { orderId, status: DeliveryStatus.OFFERED } });
    if (open && open.expiresAt > new Date()) return; // există deja o ofertă activă

    const restaurant = await this.ds.manager.findOneOrFail(Restaurant, { where: { id: order.restaurantId } });
    const [lng, lat] = restaurant.location.coordinates;
    const tried = (await this.ds.manager.find(Delivery, { where: { orderId } })).map((d) => d.courierId);
    const candidates = (await this.redis.nearbyCouriers(lat, lng, SEARCH_RADIUS_M)).filter((c) => !tried.includes(c.id));
    if (!candidates.length) { this.log.debug(`comanda ${order.shortCode}: niciun curier disponibil, reîncerc`); return; }

    // Sar peste curierii cu o cursă activă.
    for (const c of candidates) {
      const busy = await this.ds.manager.count(Delivery, { where: { courierId: c.id, status: DeliveryStatus.ACCEPTED } })
        + await this.ds.manager.count(Delivery, { where: { courierId: c.id, status: DeliveryStatus.PICKED_UP } });
      if (busy >= 2) continue;
      await this.offerTo(order, restaurant, c.id, c.distanceM);
      return;
    }
  }

  private async offerTo(order: Order, restaurant: Restaurant, courierId: string, pickupM: number) {
    const settings = await this.orders.getSettings();
    const dropoffM = order.distanceMeters;
    const expiresAt = new Date(Date.now() + OFFER_SECONDS * 1000);
    const d = await this.ds.manager.save(Delivery, this.ds.manager.create(Delivery, {
      orderId: order.id, courierId, status: DeliveryStatus.OFFERED, expiresAt,
      pickupDistanceMeters: pickupM, dropoffDistanceMeters: dropoffM,
      courierEarningMinor: this.pricing.courierEarning(settings, pickupM, dropoffM),
    }));
    this.rt.emit(rooms.courier(courierId), 'offer.new', {
      deliveryId: d.id,
      orderId: order.id,
      shortCode: order.shortCode,
      restaurantName: restaurant.name,
      pickupAddress: restaurant.address,
      pickupLat: restaurant.location.coordinates[1],
      pickupLng: restaurant.location.coordinates[0],
      dropoffAddress: order.dropoffAddress,
      dropoffLat: order.dropoffLocation.coordinates[1],
      dropoffLng: order.dropoffLocation.coordinates[0],
      pickupDistanceMeters: pickupM,
      dropoffDistanceMeters: dropoffM,
      itemCount: order.items.reduce((n, i) => n + i.quantity, 0),
      earningMinor: d.courierEarningMinor,
      expiresAt: expiresAt.toISOString(),
    });
    this.timers.set(d.id, setTimeout(() => void this.expire(d.id), OFFER_SECONDS * 1000 + 500));
  }

  private async expire(deliveryId: string) {
    this.timers.delete(deliveryId);
    const res = await this.ds.manager.update(Delivery, { id: deliveryId, status: DeliveryStatus.OFFERED }, { status: DeliveryStatus.EXPIRED, respondedAt: new Date() });
    if (!res.affected) return;
    const d = await this.ds.manager.findOneOrFail(Delivery, { where: { id: deliveryId } });
    this.rt.emit(rooms.courier(d.courierId), 'offer.expired', { deliveryId });
    await this.dispatch(d.orderId);
  }

  async decline(courier: AuthUser, deliveryId: string) {
    const res = await this.ds.manager.update(Delivery, { id: deliveryId, courierId: courier.id, status: DeliveryStatus.OFFERED }, { status: DeliveryStatus.DECLINED, respondedAt: new Date() });
    if (!res.affected) return;
    const t = this.timers.get(deliveryId); if (t) { clearTimeout(t); this.timers.delete(deliveryId); }
    const d = await this.ds.manager.findOneOrFail(Delivery, { where: { id: deliveryId } });
    await this.dispatch(d.orderId);
  }

  /** Acceptarea e atomică: UPDATE condiționat pe starea OFFERED și pe expirare, deci doar o acceptare reușește. */
  async accept(courier: AuthUser, deliveryId: string): Promise<Order> {
    const res = await this.ds.manager.createQueryBuilder().update(Delivery)
      .set({ status: DeliveryStatus.ACCEPTED, respondedAt: new Date() })
      .where('id = :id AND courier_id = :c AND status = :s AND expires_at > now()', { id: deliveryId, c: courier.id, s: DeliveryStatus.OFFERED })
      .execute();
    if (!res.affected) {
      const { ConflictException } = await import('@nestjs/common');
      throw new ConflictException({ code: 'OFFER_NOT_AVAILABLE', message: 'Oferta a expirat sau a fost preluată' });
    }
    const t = this.timers.get(deliveryId); if (t) { clearTimeout(t); this.timers.delete(deliveryId); }
    const d = await this.ds.manager.findOneOrFail(Delivery, { where: { id: deliveryId } });
    let order = await this.orders.findOne(d.orderId);
    // Dacă mâncarea e deja gata, comanda devine ASSIGNED acum; altfel curierul e doar legat de ea și ASSIGNED vine la „gata”.
    await this.ds.manager.update(Order, { id: order.id }, { courierId: courier.id });
    order = await this.orders.findOne(order.id);
    if (order.status === S.READY_FOR_PICKUP) order = await this.orders.transition(order.id, S.ASSIGNED, 'SYSTEM', null, { courierId: courier.id });
    else this.orders.publish(order, order.status);
    return order;
  }

  /** Apelat când restaurantul marchează „gata”: dacă are deja curier acceptat, trece direct în ASSIGNED. */
  async onReady(orderId: string) {
    const o = await this.orders.findOne(orderId);
    if (o.courierId && o.status === S.READY_FOR_PICKUP) await this.orders.transition(orderId, S.ASSIGNED, 'SYSTEM', null, { courierId: o.courierId });
    else if (!o.courierId) await this.dispatch(orderId);
  }

  private async sweep() {
    try {
      const rows = await this.ds.manager.find(Order, { where: [{ status: S.PREPARING }, { status: S.READY_FOR_PICKUP }] });
      for (const o of rows) if (!o.courierId) await this.dispatch(o.id);
    } catch (e) { this.log.warn('sweep: ' + e); }
  }
}
