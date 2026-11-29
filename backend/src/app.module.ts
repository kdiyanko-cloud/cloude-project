import { Module, OnModuleInit } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule, InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AuthGuard } from './common/auth.guard';
import { ALL_ENTITIES } from './database/entities';
import { RedisModule } from './redis/redis.module';
import { RealtimeModule } from './realtime/realtime.module';
import { AuthModule } from './auth/auth.module';
import { AppUpdatesModule } from './app-updates/app-updates.module';
import { OrdersService } from './orders/orders.service';
import { PricingService } from './orders/pricing.service';
import { CustomerController } from './orders/customer.controller';
import { RestaurantController } from './restaurant/restaurant.controller';
import { CourierController } from './courier/courier.controller';
import { DispatchService } from './courier/dispatch.service';
import { AdminController } from './admin/admin.controller';
import { RealtimeGateway } from './realtime/realtime.gateway';
import { CourierLocation } from './database/entities';

const secret = process.env.JWT_SECRET;
if (!secret || secret.length < 24) throw new Error('JWT_SECRET lipsește sau e prea scurt (minimum 24 de caractere)');

@Module({
  imports: [
    TypeOrmModule.forRoot({ type: 'postgres', url: process.env.DATABASE_URL, entities: ALL_ENTITIES, synchronize: false }),
    JwtModule.register({ global: true, secret }),
    RedisModule, RealtimeModule, AuthModule, AppUpdatesModule,
  ],
  controllers: [CustomerController, RestaurantController, CourierController, AdminController],
  providers: [OrdersService, PricingService, DispatchService, { provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule implements OnModuleInit {
  private lastSaved = new Map<string, number>();
  constructor(private readonly rt: RealtimeGateway, @InjectDataSource() private readonly ds: DataSource) {}

  onModuleInit() {
    // Istoricul GPS se scrie în PostgreSQL cel mult o dată la 30 s per curier; poziția curentă stă în Redis.
    this.rt.onLocation = async (courierId, p) => {
      const now = Date.now();
      if (now - (this.lastSaved.get(courierId) ?? 0) < 30_000) return;
      this.lastSaved.set(courierId, now);
      const [{ id }] = await this.ds.query(`SELECT id FROM orders WHERE courier_id=$1 AND status IN ('ASSIGNED','PICKED_UP','DELIVERING') ORDER BY created_at DESC LIMIT 1`, [courierId]).then((r) => (r.length ? r : [{ id: null }]));
      await this.ds.query(
        `INSERT INTO courier_locations (courier_id, location, heading, speed, accuracy, order_id, recorded_at) VALUES ($1, ST_SetSRID(ST_MakePoint($3,$2),4326)::geography, $4,$5,$6,$7,$8)`,
        [courierId, p.lat, p.lng, p.heading ?? null, p.speed ?? null, p.accuracy ?? null, id, p.recordedAt],
      );
      if (id) {
        const o = await this.ds.query('SELECT customer_id FROM orders WHERE id=$1', [id]);
        if (o[0]) this.rt.emit(`customer:${o[0].customer_id}`, 'courier.location', { courierId, orderId: id, lat: p.lat, lng: p.lng, heading: p.heading ?? null });
      }
    };
  }
}
