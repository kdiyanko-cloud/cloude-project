import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { Actor, ApprovalStatus, OrderStatus as S, Role } from '../common/enums';
import { notFound } from '../common/errors';
import { AuthUser } from '../common/roles.decorator';
import { point } from '../common/geo';
import { Delivery, MenuItem, Order, OrderItem, OrderStatusHistory, PricingSettings, Restaurant, Voucher } from '../database/entities';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { rooms } from '../realtime/events';
import { OrderStateMachine } from './order-state-machine';
import { PricingService } from './pricing.service';

export interface CreateOrderInput {
  restaurantId: string;
  items: { menuItemId: string; quantity: number; note?: string }[];
  dropoffAddress: string;
  dropoffLat: number;
  dropoffLng: number;
  voucherCode?: string;
  note?: string;
}

export interface TransitionOptions { reason?: string; prepMinutes?: number; courierId?: string }

export const orderDto = (o: Order) => ({
  id: o.id,
  shortCode: o.shortCode,
  status: o.status,
  restaurantId: o.restaurantId,
  customerId: o.customerId,
  courierId: o.courierId,
  items: (o.items ?? []).map((i) => ({ menuItemId: i.menuItemId, name: i.nameSnapshot, unitPriceMinor: i.unitPriceMinor, quantity: i.quantity, note: i.note })),
  subtotalMinor: o.subtotalMinor,
  deliveryFeeMinor: o.deliveryFeeMinor,
  discountMinor: o.discountMinor,
  totalMinor: o.totalMinor,
  prepMinutes: o.prepMinutes,
  rejectReason: o.rejectReason,
  customerNote: o.customerNote,
  dropoffAddress: o.dropoffAddress,
  dropoffLat: o.dropoffLocation.coordinates[1],
  dropoffLng: o.dropoffLocation.coordinates[0],
  createdAt: o.createdAt,
  acceptedAt: o.acceptedAt,
  readyAt: o.readyAt,
  pickedUpAt: o.pickedUpAt,
  deliveredAt: o.deliveredAt,
});

@Injectable()
export class OrdersService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly pricing: PricingService,
    private readonly rt: RealtimeGateway,
  ) {}

  async getSettings(m: EntityManager = this.ds.manager): Promise<PricingSettings> {
    return (await m.findOne(PricingSettings, { where: { id: 1 } })) ?? m.save(PricingSettings, m.create(PricingSettings, { id: 1 }));
  }

  /** Creează comanda. Prețurile se iau din baza de date; tot ce vine din client în afară de produse/cantități e ignorat. */
  async create(customer: AuthUser, input: CreateOrderInput): Promise<Order> {
    if (!input.items?.length) throw new BadRequestException({ code: 'EMPTY_ORDER', message: 'Coșul este gol' });
    if (input.items.some((i) => !Number.isInteger(i.quantity) || i.quantity < 1 || i.quantity > 50)) {
      throw new BadRequestException({ code: 'BAD_QUANTITY', message: 'Cantitate invalidă' });
    }
    const order = await this.ds.transaction(async (m) => {
      const restaurant = await m.findOne(Restaurant, { where: { id: input.restaurantId } });
      if (!restaurant || restaurant.approvalStatus !== ApprovalStatus.APPROVED) throw notFound('Restaurantul');
      if (!restaurant.isOpen) throw new BadRequestException({ code: 'RESTAURANT_CLOSED', message: 'Restaurantul este închis' });

      const ids = [...new Set(input.items.map((i) => i.menuItemId))];
      const menu = await m.createQueryBuilder(MenuItem, 'mi').where('mi.id IN (:...ids)', { ids }).andWhere('mi.restaurant_id = :rid', { rid: restaurant.id }).getMany();
      const byId = new Map(menu.map((x) => [x.id, x]));
      const lines: OrderItem[] = [];
      let subtotal = 0;
      for (const it of input.items) {
        const mi = byId.get(it.menuItemId);
        if (!mi) throw new BadRequestException({ code: 'ITEM_NOT_FOUND', message: 'Produs inexistent la acest restaurant' });
        if (!mi.isAvailable) throw new BadRequestException({ code: 'ITEM_UNAVAILABLE', message: `${mi.name} nu mai este disponibil` });
        subtotal += mi.priceMinor * it.quantity;
        lines.push(m.create(OrderItem, { menuItemId: mi.id, nameSnapshot: mi.name, unitPriceMinor: mi.priceMinor, quantity: it.quantity, note: it.note ?? null }));
      }

      const settings = await this.getSettings(m);
      if (subtotal < settings.minOrderMinor) throw new BadRequestException({ code: 'BELOW_MIN_ORDER', message: 'Sub valoarea minimă a comenzii' });

      const [{ d }] = await m.query(
        'SELECT ST_Distance(location, ST_SetSRID(ST_MakePoint($2,$3),4326)::geography) AS d FROM restaurants WHERE id=$1',
        [restaurant.id, input.dropoffLng, input.dropoffLat],
      );
      const distance = Math.round(Number(d));
      if (distance > Number(settings.maxDeliveryKm) * 1000) throw new BadRequestException({ code: 'OUT_OF_ZONE', message: 'Adresa este în afara zonei de livrare' });

      let discount = 0;
      let code: string | null = null;
      if (input.voucherCode) {
        const v = await m.findOne(Voucher, { where: { code: input.voucherCode.trim().toUpperCase() }, lock: { mode: 'pessimistic_write' } });
        const chk = this.pricing.checkVoucher(v, subtotal, restaurant.id);
        if (!chk.ok) throw new BadRequestException({ code: chk.reason, message: 'Voucher invalid' });
        discount = chk.discountMinor;
        code = v!.code;
        await m.increment(Voucher, { id: v!.id }, 'usedCount', 1);
      }

      const p = this.pricing.breakdown(settings, subtotal, distance, discount);
      const o = m.create(Order, {
        restaurantId: restaurant.id, customerId: customer.id, status: S.CREATED, items: lines,
        subtotalMinor: p.subtotalMinor, deliveryFeeMinor: p.deliveryFeeMinor, serviceFeeMinor: p.serviceFeeMinor,
        discountMinor: p.discountMinor, totalMinor: p.totalMinor, voucherCode: code,
        customerNote: input.note ?? null, dropoffAddress: input.dropoffAddress,
        dropoffLocation: point(input.dropoffLat, input.dropoffLng), distanceMeters: distance,
      });
      const saved = await m.save(o);
      await m.save(OrderStatusHistory, m.create(OrderStatusHistory, { orderId: saved.id, fromStatus: null, toStatus: S.CREATED, actor: Role.CUSTOMER, actorId: customer.id }));
      return saved;
    });
    this.rt.emit(rooms.restaurant(order.restaurantId), 'order.created', orderDto(order));
    this.rt.emit(rooms.admins, 'order.created', orderDto(order));
    this.rt.emit(rooms.customer(order.customerId), 'order.updated', { ...orderDto(order), previousStatus: null });
    return order;
  }

  /**
   * Singura cale prin care se schimbă starea unei comenzi.
   * Blocare pe rând + verificare tranziție + istoric, toate într-o tranzacție.
   */
  async transition(orderId: string, to: S, actor: Actor, actorUser: AuthUser | null, opts: TransitionOptions = {}): Promise<Order> {
    const { order, previous } = await this.ds.transaction(async (m) => {
      const o = await m.findOne(Order, { where: { id: orderId }, lock: { mode: 'pessimistic_write' }, loadEagerRelations: false });
      if (!o) throw notFound('Comanda');
      o.items = await m.find(OrderItem, { where: { order: { id: orderId } } });
      this.assertOwnership(o, actor, actorUser);
      OrderStateMachine.assertTransition(o.status, to, actor, opts.reason);
      if (o.status === S.CREATED && to === S.ACCEPTED) OrderStateMachine.assertPrepMinutes(opts.prepMinutes);

      const prev = o.status;
      o.status = to;
      const now = new Date();
      if (to === S.ACCEPTED) { o.prepMinutes = opts.prepMinutes!; o.acceptedAt = now; }
      if (to === S.REJECTED) o.rejectReason = opts.reason!.trim();
      if (to === S.CANCELLED) o.cancelReason = opts.reason?.trim() ?? null;
      if (to === S.READY_FOR_PICKUP) o.readyAt = now;
      if (to === S.ASSIGNED && opts.courierId) o.courierId = opts.courierId;
      if (to === S.READY_FOR_PICKUP && prev === S.ASSIGNED) o.courierId = null;
      if (to === S.PICKED_UP) o.pickedUpAt = now;
      if (to === S.DELIVERED) o.deliveredAt = now;
      await m.save(o);
      await m.save(OrderStatusHistory, m.create(OrderStatusHistory, { orderId, fromStatus: prev, toStatus: to, actor, actorId: actorUser?.id ?? null, reason: opts.reason ?? null }));

      if (to === S.PICKED_UP) await m.update(Delivery, { orderId, status: 'ACCEPTED' as any }, { status: 'PICKED_UP' as any });
      if (to === S.DELIVERED) await m.update(Delivery, { orderId, status: 'PICKED_UP' as any }, { status: 'DELIVERED' as any, completedAt: now });
      if (to === S.CANCELLED || to === S.REJECTED) {
        await m.createQueryBuilder().update(Delivery).set({ status: 'CANCELLED' as any }).where('order_id = :id AND status IN (:...s)', { id: orderId, s: ['OFFERED', 'ACCEPTED', 'PICKED_UP'] }).execute();
      }
      return { order: o, previous: prev };
    });

    this.publish(order, previous);

    // Pașii automați ai sistemului.
    if (to === S.ACCEPTED) return this.transition(orderId, S.PREPARING, 'SYSTEM', null);
    if (to === S.PICKED_UP) return this.transition(orderId, S.DELIVERING, 'SYSTEM', null);
    return order;
  }

  private assertOwnership(o: Order, actor: Actor, u: AuthUser | null) {
    if (actor === 'SYSTEM' || actor === Role.ADMIN) return;
    if (!u) throw new ForbiddenException();
    if (actor === Role.RESTAURANT && o.restaurantId !== u.restaurantId) throw new ForbiddenException({ code: 'NOT_YOUR_ORDER' });
    if (actor === Role.COURIER && o.courierId !== u.id) throw new ForbiddenException({ code: 'NOT_YOUR_ORDER' });
    if (actor === Role.CUSTOMER && o.customerId !== u.id) throw new ForbiddenException({ code: 'NOT_YOUR_ORDER' });
  }

  publish(o: Order, previous: S | null) {
    const msg = { ...orderDto(o), previousStatus: previous };
    this.rt.emit(rooms.restaurant(o.restaurantId), 'order.updated', msg);
    this.rt.emit(rooms.customer(o.customerId), 'order.updated', msg);
    this.rt.emit(rooms.admins, 'order.updated', msg);
    if (o.courierId) this.rt.emit(rooms.courier(o.courierId), 'order.updated', msg);
  }

  async findOne(id: string): Promise<Order> {
    const o = await this.ds.manager.findOne(Order, { where: { id }, relations: { items: true } });
    if (!o) throw notFound('Comanda');
    return o;
  }
}
