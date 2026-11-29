import { Body, Controller, ForbiddenException, Get, Param, Post, Query } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ArrayMinSize, IsArray, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ApprovalStatus, OrderStatus, Role } from '../common/enums';
import { AuthUser, CurrentUser, Roles } from '../common/roles.decorator';
import { Order, MenuItem, Restaurant, Voucher } from '../database/entities';
import { OrdersService, orderDto } from './orders.service';
import { PricingService } from './pricing.service';

class ItemDto {
  @IsUUID() menuItemId: string;
  @IsInt() @Min(1) @Max(50) quantity: number;
  @IsOptional() @IsString() note?: string;
}
class CreateOrderDto {
  @IsUUID() restaurantId: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => ItemDto) items: ItemDto[];
  @IsString() dropoffAddress: string;
  @IsNumber() dropoffLat: number;
  @IsNumber() dropoffLng: number;
  @IsOptional() @IsString() voucherCode?: string;
  @IsOptional() @IsString() note?: string;
}
class CancelDto { @IsOptional() @IsString() reason?: string }

/** Rutele aplicației Android Client. */
@Controller('api/v1/customer')
@Roles(Role.CUSTOMER)
export class CustomerController {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly orders: OrdersService,
    private readonly pricing: PricingService,
  ) {}

  /** Restaurante deschise, cele mai apropiate primele (PostGIS). */
  @Get('restaurants')
  async restaurants(@Query('lat') lat: string, @Query('lng') lng: string) {
    const la = Number(lat), ln = Number(lng);
    if (!Number.isFinite(la) || !Number.isFinite(ln)) return [];
    const settings = await this.orders.getSettings();
    const rows = await this.ds.query(
      `SELECT id, name, address, is_open AS "isOpen", image_url AS "imageUrl",
              ST_Distance(location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography) AS distance
         FROM restaurants
        WHERE approval_status = $3
          AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($2,$1),4326)::geography, $4)
        ORDER BY is_open DESC, distance ASC LIMIT 100`,
      [la, ln, ApprovalStatus.APPROVED, Number(settings.maxDeliveryKm) * 1000],
    );
    return rows.map((r: any) => ({ ...r, distanceMeters: Math.round(Number(r.distance)), deliveryFeeMinor: this.pricing.deliveryFee(settings, Number(r.distance)) }));
  }

  @Get('restaurants/:id/menu')
  menu(@Param('id') id: string) {
    return this.ds.manager.find(MenuItem, { where: { restaurantId: id }, order: { category: 'ASC', name: 'ASC' } });
  }

  /** Previzualizare preț: același calcul ca la comandă, ca totalul afișat să fie cel facturat. */
  @Post('orders/quote')
  async quote(@Body() b: CreateOrderDto) {
    const settings = await this.orders.getSettings();
    const ids = b.items.map((i) => i.menuItemId);
    const menu = await this.ds.manager.createQueryBuilder(MenuItem, 'mi').where('mi.id IN (:...ids)', { ids }).getMany();
    const price = new Map(menu.map((m) => [m.id, m.priceMinor]));
    const subtotal = b.items.reduce((s, i) => s + (price.get(i.menuItemId) ?? 0) * i.quantity, 0);
    const [{ d }] = await this.ds.query('SELECT ST_Distance(location, ST_SetSRID(ST_MakePoint($2,$3),4326)::geography) AS d FROM restaurants WHERE id=$1', [b.restaurantId, b.dropoffLng, b.dropoffLat]);
    let discount = 0, voucherError: string | null = null;
    if (b.voucherCode) {
      const v = await this.ds.manager.findOne(Voucher, { where: { code: b.voucherCode.trim().toUpperCase() } });
      const chk = this.pricing.checkVoucher(v, subtotal, b.restaurantId);
      if (chk.ok) discount = chk.discountMinor; else voucherError = chk.reason ?? null;
    }
    return { ...this.pricing.breakdown(settings, subtotal, Math.round(Number(d)), discount), voucherError };
  }

  @Post('orders')
  async create(@CurrentUser() u: AuthUser, @Body() b: CreateOrderDto) { return orderDto(await this.orders.create(u, b)); }

  @Get('orders')
  async mine(@CurrentUser() u: AuthUser) {
    const rows = await this.ds.manager.find(Order, { where: { customerId: u.id }, order: { createdAt: 'DESC' }, take: 50, relations: { items: true } });
    return rows.map(orderDto);
  }

  @Get('orders/:id')
  async one(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const o = await this.orders.findOne(id);
    if (o.customerId !== u.id) throw new ForbiddenException({ code: 'NOT_YOUR_ORDER' });
    return orderDto(o);
  }

  @Post('orders/:id/cancel')
  async cancel(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: CancelDto) {
    return orderDto(await this.orders.transition(id, OrderStatus.CANCELLED, Role.CUSTOMER, u, { reason: b.reason }));
  }
}
