import { Body, Controller, ForbiddenException, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { IsBoolean, IsInt, IsOptional, IsString, Min } from 'class-validator';
import { OrderStatus as S, Role } from '../common/enums';
import { AuthUser, CurrentUser, Roles } from '../common/roles.decorator';
import { MenuItem, Order, Restaurant } from '../database/entities';
import { OrdersService, orderDto } from '../orders/orders.service';
import { DispatchService } from '../courier/dispatch.service';

class AcceptDto { @IsInt() prepMinutes: number }
class RejectDto { @IsString() reason: string }
class AvailabilityDto { @IsBoolean() isAvailable: boolean }
class OpenDto { @IsBoolean() isOpen: boolean }
class MenuItemDto {
  @IsString() name: string;
  @IsOptional() @IsString() description?: string;
  @IsInt() @Min(1) priceMinor: number;
  @IsOptional() @IsString() category?: string;
}

/** Rutele tabletei restaurantului. Toate sunt limitate la restaurantul din token. */
@Controller('api/v1/restaurant')
@Roles(Role.RESTAURANT)
export class RestaurantController {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly orders: OrdersService,
    private readonly dispatch: DispatchService,
  ) {}

  private rid(u: AuthUser): string {
    if (!u.restaurantId) throw new ForbiddenException({ code: 'NO_RESTAURANT' });
    return u.restaurantId;
  }

  /** Comenzile active (și opțional istoricul) ale restaurantului. */
  @Get('orders')
  async list(@CurrentUser() u: AuthUser, @Query('scope') scope?: 'active' | 'history') {
    const active = [S.CREATED, S.ACCEPTED, S.PREPARING, S.READY_FOR_PICKUP, S.ASSIGNED, S.PICKED_UP, S.DELIVERING];
    const qb = this.ds.manager.createQueryBuilder(Order, 'o').leftJoinAndSelect('o.items', 'i').where('o.restaurant_id = :r', { r: this.rid(u) });
    if (scope === 'history') qb.andWhere('o.status NOT IN (:...a)', { a: active }).orderBy('o.created_at', 'DESC').take(100);
    else qb.andWhere('o.status IN (:...a)', { a: active }).orderBy('o.created_at', 'ASC');
    return (await qb.getMany()).map(orderDto);
  }

  @Post('orders/:id/accept')
  async accept(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: AcceptDto) {
    const o = await this.orders.transition(id, S.ACCEPTED, Role.RESTAURANT, u, { prepMinutes: b.prepMinutes });
    void this.dispatch.dispatch(id); // caută curier în paralel cu prepararea
    return orderDto(o);
  }

  @Post('orders/:id/reject')
  async reject(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: RejectDto) {
    return orderDto(await this.orders.transition(id, S.REJECTED, Role.RESTAURANT, u, { reason: b.reason }));
  }

  @Post('orders/:id/ready')
  async ready(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const o = await this.orders.transition(id, S.READY_FOR_PICKUP, Role.RESTAURANT, u);
    await this.dispatch.onReady(id);
    return orderDto(await this.orders.findOne(o.id));
  }

  @Get('menu')
  menu(@CurrentUser() u: AuthUser) {
    return this.ds.manager.find(MenuItem, { where: { restaurantId: this.rid(u) }, order: { category: 'ASC', name: 'ASC' } });
  }

  @Post('menu')
  addItem(@CurrentUser() u: AuthUser, @Body() b: MenuItemDto) {
    return this.ds.manager.save(MenuItem, this.ds.manager.create(MenuItem, { ...b, restaurantId: this.rid(u) }));
  }

  /** Activare / dezactivare rapidă a unui produs (stoc epuizat). Verifică că produsul e al acestui restaurant. */
  @Patch('menu/:itemId/availability')
  async availability(@CurrentUser() u: AuthUser, @Param('itemId') itemId: string, @Body() b: AvailabilityDto) {
    const r = await this.ds.manager.update(MenuItem, { id: itemId, restaurantId: this.rid(u) }, { isAvailable: b.isAvailable });
    if (!r.affected) throw new ForbiddenException({ code: 'NOT_YOUR_ITEM' });
    return { ok: true };
  }

  @Put('open')
  async setOpen(@CurrentUser() u: AuthUser, @Body() b: OpenDto) {
    await this.ds.manager.update(Restaurant, { id: this.rid(u) }, { isOpen: b.isOpen });
    return { isOpen: b.isOpen };
  }

  /** Sumarul zilei curente (fusul României). */
  @Get('summary/today')
  async today(@CurrentUser() u: AuthUser) {
    const [row] = await this.ds.query(
      `SELECT COUNT(*) FILTER (WHERE status='DELIVERED')::int AS delivered,
              COUNT(*) FILTER (WHERE status IN ('REJECTED','CANCELLED'))::int AS rejected,
              COALESCE(SUM(subtotal_minor) FILTER (WHERE status='DELIVERED'),0)::int AS "salesMinor",
              COALESCE(AVG(subtotal_minor) FILTER (WHERE status='DELIVERED'),0)::int AS "avgOrderMinor"
         FROM orders
        WHERE restaurant_id=$1 AND created_at >= date_trunc('day', now() AT TIME ZONE 'Europe/Bucharest') AT TIME ZONE 'Europe/Bucharest'`,
      [this.rid(u)],
    );
    const top = await this.ds.query(
      `SELECT oi.name_snapshot AS name, SUM(oi.quantity)::int AS qty
         FROM order_items oi JOIN orders o ON o.id=oi.order_id
        WHERE o.restaurant_id=$1 AND o.status='DELIVERED' AND o.created_at >= date_trunc('day', now() AT TIME ZONE 'Europe/Bucharest') AT TIME ZONE 'Europe/Bucharest'
        GROUP BY oi.name_snapshot ORDER BY qty DESC LIMIT 5`,
      [this.rid(u)],
    );
    return { ...row, topItems: top };
  }
}
