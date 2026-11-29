import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { IsBoolean } from 'class-validator';
import { DeliveryStatus, OrderStatus as S, Role } from '../common/enums';
import { AuthUser, CurrentUser, Roles } from '../common/roles.decorator';
import { Delivery, Order, User } from '../database/entities';
import { OrdersService, orderDto } from '../orders/orders.service';
import { DispatchService } from './dispatch.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { rooms } from '../realtime/events';

class OnlineDto { @IsBoolean() online: boolean }

@Controller('api/v1/courier')
@Roles(Role.COURIER)
export class CourierController {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly orders: OrdersService,
    private readonly dispatch: DispatchService,
    private readonly rt: RealtimeGateway,
  ) {}

  @Put('online')
  async online(@CurrentUser() u: AuthUser, @Body() b: OnlineDto) {
    await this.ds.manager.update(User, { id: u.id }, { isOnline: b.online });
    this.rt.emit(rooms.admins, 'courier.presence', { courierId: u.id, online: b.online });
    return { online: b.online };
  }

  /** Comenzile active ale curierului (pentru reconectare: ecranul se refac din răspuns, nu din evenimente pierdute). */
  @Get('orders/active')
  async active(@CurrentUser() u: AuthUser) {
    const rows = await this.ds.manager.createQueryBuilder(Order, 'o').leftJoinAndSelect('o.items', 'i')
      .where('o.courier_id = :c AND o.status IN (:...s)', { c: u.id, s: [S.PREPARING, S.READY_FOR_PICKUP, S.ASSIGNED, S.PICKED_UP, S.DELIVERING] })
      .orderBy('o.created_at', 'ASC').getMany();
    // Curierul are nevoie de numele și locația restaurantului ca să navigheze, chiar dacă a pierdut oferta inițială.
    const ids = [...new Set(rows.map((o) => o.restaurantId))];
    const rs: any[] = ids.length ? await this.ds.query('SELECT id, name, address, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng FROM restaurants WHERE id = ANY($1)', [ids]) : [];
    const byId = new Map(rs.map((r) => [r.id, r]));
    return rows.map((o) => {
      const r = byId.get(o.restaurantId);
      return { ...orderDto(o), restaurantName: r?.name, pickupAddress: r?.address, pickupLat: r?.lat, pickupLng: r?.lng };
    });
  }

  /** Oferta în așteptare, dacă există, ca să apară și după o reconectare. */
  @Get('offers/pending')
  async pending(@CurrentUser() u: AuthUser) {
    return this.ds.manager.createQueryBuilder(Delivery, 'd').where('d.courier_id = :c AND d.status = :s AND d.expires_at > now()', { c: u.id, s: DeliveryStatus.OFFERED }).getMany();
  }

  @Post('offers/:deliveryId/accept')
  async accept(@CurrentUser() u: AuthUser, @Param('deliveryId') id: string) { return orderDto(await this.dispatch.accept(u, id)); }

  @Post('offers/:deliveryId/decline')
  async decline(@CurrentUser() u: AuthUser, @Param('deliveryId') id: string) { await this.dispatch.decline(u, id); return { ok: true }; }

  @Post('orders/:id/picked-up')
  async pickedUp(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return orderDto(await this.orders.transition(id, S.PICKED_UP, Role.COURIER, u));
  }

  @Post('orders/:id/delivered')
  async delivered(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return orderDto(await this.orders.transition(id, S.DELIVERED, Role.COURIER, u));
  }

  @Get('history')
  async history(@CurrentUser() u: AuthUser) {
    const rows = await this.ds.query(
      `SELECT d.id, o.short_code AS "shortCode", r.name AS "restaurantName", d.completed_at AS "completedAt",
              (d.pickup_distance_meters + d.dropoff_distance_meters) AS "distanceMeters", d.courier_earning_minor AS "earningMinor", d.tip_minor AS "tipMinor"
         FROM deliveries d JOIN orders o ON o.id=d.order_id JOIN restaurants r ON r.id=o.restaurant_id
        WHERE d.courier_id=$1 AND d.status='DELIVERED' ORDER BY d.completed_at DESC LIMIT 100`, [u.id]);
    return rows;
  }

  /** Câștiguri pe ultimele 7 zile + azi. */
  @Get('earnings')
  async earnings(@CurrentUser() u: AuthUser) {
    const days = await this.ds.query(
      `SELECT to_char(day, 'YYYY-MM-DD') AS day, COALESCE(SUM(d.courier_earning_minor + d.tip_minor),0)::int AS "earnedMinor", COUNT(d.id)::int AS trips
         FROM generate_series((now() AT TIME ZONE 'Europe/Bucharest')::date - 6, (now() AT TIME ZONE 'Europe/Bucharest')::date, interval '1 day') AS day
         LEFT JOIN deliveries d ON d.courier_id=$1 AND d.status='DELIVERED' AND (d.completed_at AT TIME ZONE 'Europe/Bucharest')::date = day::date
        GROUP BY day ORDER BY day`, [u.id]);
    const total = days.reduce((s: number, d: any) => s + d.earnedMinor, 0);
    const trips = days.reduce((s: number, d: any) => s + d.trips, 0);
    return { days, weekTotalMinor: total, weekTrips: trips, todayMinor: days.at(-1)?.earnedMinor ?? 0, todayTrips: days.at(-1)?.trips ?? 0 };
  }
}
