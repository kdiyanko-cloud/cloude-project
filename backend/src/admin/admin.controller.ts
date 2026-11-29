import { Body, Controller, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { IsEnum, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';
import { ApprovalStatus, OrderStatus as S, Role } from '../common/enums';
import { AuthUser, CurrentUser, Roles } from '../common/roles.decorator';
import { notFound } from '../common/errors';
import { Order, PricingSettings, Restaurant, User, Voucher } from '../database/entities';
import { VoucherType } from '../database/entities/voucher.entity';
import { OrdersService, orderDto } from '../orders/orders.service';
import { DispatchService } from '../courier/dispatch.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RedisService } from '../redis/redis.service';

class ReasonDto { @IsString() reason: string }
class ApprovalDto { @IsIn([ApprovalStatus.APPROVED, ApprovalStatus.REJECTED]) status: ApprovalStatus }
class PricingDto {
  @IsOptional() @IsInt() @Min(0) baseFeeMinor?: number;
  @IsOptional() @IsInt() @Min(0) perKmMinor?: number;
  @IsOptional() @IsNumber() @Min(0) freeKm?: number;
  @IsOptional() @IsInt() @Min(0) minOrderMinor?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100) serviceFeePercent?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100) defaultCommissionPercent?: number;
  @IsOptional() @IsInt() @Min(0) courierBaseMinor?: number;
  @IsOptional() @IsInt() @Min(0) courierPerKmMinor?: number;
  @IsOptional() @IsNumber() @Min(1) @Max(30) maxDeliveryKm?: number;
}
class CommissionDto { @IsNumber() @Min(0) @Max(100) commissionPercent: number }
class VoucherDto {
  @IsString() code: string;
  @IsEnum(VoucherType) type: VoucherType;
  @IsInt() @Min(1) value: number;
  @IsOptional() @IsInt() maxDiscountMinor?: number;
  @IsOptional() @IsInt() minOrderMinor?: number;
  @IsOptional() @IsInt() maxUses?: number;
  @IsOptional() @IsString() restaurantId?: string;
  @IsOptional() @IsString() validTo?: string;
}
class CreateRestaurantDto {
  @IsString() name: string;
  @IsString() address: string;
  @IsNumber() lat: number;
  @IsNumber() lng: number;
  @IsString() ownerName: string;
  @IsString() ownerPhone: string;
  @IsString() ownerPassword: string;
}

@Controller('api/v1/admin')
@Roles(Role.ADMIN)
export class AdminController {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly orders: OrdersService,
    private readonly dispatch: DispatchService,
    private readonly rt: RealtimeGateway,
    private readonly redis: RedisService,
  ) {}

  /** Comenzi cu filtrare și căutare (cod, restaurant, client). */
  @Get('orders')
  async list(@Query('status') status?: string, @Query('q') q?: string, @Query('limit') limit = '200') {
    const qb = this.ds.manager.createQueryBuilder(Order, 'o').leftJoinAndSelect('o.items', 'i').orderBy('o.createdAt', 'DESC').take(Math.min(500, Number(limit) || 200));
    if (status) qb.andWhere('o.status IN (:...s)', { s: status.split(',') });
    if (q?.trim()) {
      qb.andWhere(`(CAST(o.short_code AS text) = :c OR o.dropoff_address ILIKE :l
        OR o.restaurant_id IN (SELECT id FROM restaurants WHERE name ILIKE :l)
        OR o.customer_id IN (SELECT id FROM users WHERE name ILIKE :l OR phone ILIKE :l)
        OR o.courier_id IN (SELECT id FROM users WHERE name ILIKE :l))`, { c: q.replace('#', '').trim(), l: `%${q.trim()}%` });
    }
    const rows = await qb.getMany();
    const names = await this.nameMap(rows);
    return rows.map((o) => ({ ...orderDto(o), restaurantName: names.get(o.restaurantId), customerName: names.get(o.customerId), courierName: o.courierId ? names.get(o.courierId) : null }));
  }

  @Post('orders/:id/cancel')
  async cancel(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: ReasonDto) {
    return orderDto(await this.orders.transition(id, S.CANCELLED, Role.ADMIN, u, { reason: b.reason }));
  }

  /** Scoate curierul de pe comandă și caută altul. */
  @Post('orders/:id/unassign')
  async unassign(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const o = await this.orders.transition(id, S.READY_FOR_PICKUP, Role.ADMIN, u, { reason: 'dezasignat de admin' });
    await this.dispatch.dispatch(id);
    return orderDto(o);
  }

  @Get('couriers')
  async couriers(@Query('q') q?: string) {
    const rows: any[] = await this.ds.query(
      `SELECT u.id, u.name, u.phone, u.vehicle, u.is_online AS "isOnline", u.approval_status AS "approvalStatus",
              (SELECT COUNT(*) FROM orders o WHERE o.courier_id=u.id AND o.status IN ('ASSIGNED','PICKED_UP','DELIVERING'))::int AS "activeOrders"
         FROM users u WHERE u.role='COURIER' AND ($1::text IS NULL OR u.name ILIKE $1 OR u.phone ILIKE $1) ORDER BY u.is_online DESC, u.name`, [q ? `%${q}%` : null]);
    const pos = await this.redis.client.geopos('couriers:geo', ...rows.map((r) => r.id));
    return rows.map((r, i) => ({ ...r, lng: pos[i]?.[0] ? Number(pos[i]![0]) : null, lat: pos[i]?.[1] ? Number(pos[i]![1]) : null }));
  }

  @Get('restaurants')
  restaurants() {
    return this.ds.query(`SELECT id, name, address, is_open AS "isOpen", approval_status AS "approvalStatus", commission_percent AS "commissionPercent", ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng FROM restaurants ORDER BY name`);
  }

  @Post('restaurants')
  async createRestaurant(@Body() b: CreateRestaurantDto) {
    const bcrypt = await import('bcryptjs');
    return this.ds.transaction(async (m) => {
      const [r] = await m.query(
        `INSERT INTO restaurants (name, address, location, approval_status, commission_percent)
         VALUES ($1,$2,ST_SetSRID(ST_MakePoint($4,$3),4326)::geography,'APPROVED',(SELECT default_commission_percent FROM pricing_settings WHERE id=1)) RETURNING id`, [b.name, b.address, b.lat, b.lng]);
      await m.save(User, m.create(User, { role: Role.RESTAURANT, name: b.ownerName, phone: b.ownerPhone, passwordHash: await bcrypt.hash(b.ownerPassword, 12), approvalStatus: ApprovalStatus.APPROVED, restaurantId: r.id }));
      return { id: r.id };
    });
  }

  @Get('approvals')
  async approvals() {
    const restaurants = await this.ds.query(`SELECT id, name, address, 'RESTAURANT' AS kind FROM restaurants WHERE approval_status='PENDING'`);
    const couriers = await this.ds.query(`SELECT id, name, phone, vehicle, 'COURIER' AS kind FROM users WHERE role='COURIER' AND approval_status='PENDING'`);
    return [...restaurants, ...couriers];
  }

  @Post('restaurants/:id/approval')
  async approveRestaurant(@Param('id') id: string, @Body() b: ApprovalDto) {
    const r = await this.ds.manager.update(Restaurant, { id }, { approvalStatus: b.status });
    if (!r.affected) throw notFound('Restaurantul');
    return { ok: true };
  }

  @Post('users/:id/approval')
  async approveUser(@Param('id') id: string, @Body() b: ApprovalDto) {
    const r = await this.ds.manager.update(User, { id }, { approvalStatus: b.status });
    if (!r.affected) throw notFound('Utilizatorul');
    return { ok: true };
  }

  @Patch('restaurants/:id/commission')
  async commission(@Param('id') id: string, @Body() b: CommissionDto) {
    await this.ds.manager.update(Restaurant, { id }, { commissionPercent: String(b.commissionPercent) });
    return { ok: true };
  }

  @Get('pricing') pricing() { return this.orders.getSettings(); }
  @Put('pricing')
  async setPricing(@Body() b: PricingDto) {
    const s = await this.orders.getSettings();
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(b)) if (v !== undefined) patch[k] = typeof v === 'number' && ['freeKm', 'serviceFeePercent', 'defaultCommissionPercent', 'maxDeliveryKm'].includes(k) ? String(v) : v;
    await this.ds.manager.update(PricingSettings, { id: s.id }, patch);
    return this.orders.getSettings();
  }

  @Get('vouchers') vouchers() { return this.ds.manager.find(Voucher, { order: { createdAt: 'DESC' } }); }
  @Post('vouchers')
  createVoucher(@Body() b: VoucherDto) {
    return this.ds.manager.save(Voucher, this.ds.manager.create(Voucher, { ...b, code: b.code.trim().toUpperCase(), validTo: b.validTo ? new Date(b.validTo) : null, restaurantId: b.restaurantId ?? null, maxDiscountMinor: b.maxDiscountMinor ?? null, maxUses: b.maxUses ?? null, minOrderMinor: b.minOrderMinor ?? 0 }));
  }
  @Patch('vouchers/:id/active')
  async voucherActive(@Param('id') id: string, @Body() b: { isActive: boolean }) { await this.ds.manager.update(Voucher, { id }, { isActive: !!b.isActive }); return { ok: true }; }

  /** Cifrele de sus din Admin. */
  @Get('stats')
  async stats() {
    const [s] = await this.ds.query(
      `SELECT COUNT(*) FILTER (WHERE status NOT IN ('DELIVERED','REJECTED','CANCELLED'))::int AS "activeOrders",
              COALESCE(SUM(total_minor) FILTER (WHERE status='DELIVERED' AND created_at >= date_trunc('day', now() AT TIME ZONE 'Europe/Bucharest') AT TIME ZONE 'Europe/Bucharest'),0)::int AS "revenueTodayMinor",
              COALESCE(AVG(EXTRACT(EPOCH FROM (delivered_at - created_at))/60) FILTER (WHERE status='DELIVERED' AND created_at > now() - interval '24 hours'),0)::int AS "avgDeliveryMin"
         FROM orders`);
    const online = await this.redis.client.zcount('couriers:online', Date.now() - 60_000, '+inf');
    const [busy] = await this.ds.query(`SELECT COUNT(DISTINCT courier_id)::int AS n FROM orders WHERE status IN ('ASSIGNED','PICKED_UP','DELIVERING')`);
    return { ...s, couriersOnline: online, couriersBusy: busy.n };
  }

  private async nameMap(rows: Order[]) {
    const ids = [...new Set(rows.flatMap((o) => [o.restaurantId, o.customerId, o.courierId].filter(Boolean) as string[]))];
    const map = new Map<string, string>();
    if (!ids.length) return map;
    for (const r of await this.ds.query('SELECT id, name FROM restaurants WHERE id = ANY($1)', [ids])) map.set(r.id, r.name);
    for (const r of await this.ds.query('SELECT id, name FROM users WHERE id = ANY($1)', [ids])) map.set(r.id, r.name);
    return map;
  }
}
