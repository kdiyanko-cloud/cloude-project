import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', { lazyConnect: false, maxRetriesPerRequest: 2 });
  /** Conexiune separată: un client în mod subscribe nu mai poate rula alte comenzi. */
  readonly sub = this.client.duplicate();

  static readonly GEO = 'couriers:geo';
  static readonly ONLINE = 'couriers:online';

  async setCourierLocation(courierId: string, lat: number, lng: number): Promise<void> {
    await this.client.geoadd(RedisService.GEO, lng, lat, courierId);
    await this.client.zadd(RedisService.ONLINE, Date.now(), courierId);
  }

  async removeCourier(courierId: string): Promise<void> {
    await this.client.zrem(RedisService.GEO, courierId);
    await this.client.zrem(RedisService.ONLINE, courierId);
  }

  /** Curieri aflați la cel mult `radiusM` metri, cei mai apropiați primii, doar cei activi în ultimele 60 s. */
  async nearbyCouriers(lat: number, lng: number, radiusM: number, limit = 10): Promise<{ id: string; distanceM: number }[]> {
    const raw = (await this.client.call('GEOSEARCH', RedisService.GEO, 'FROMLONLAT', lng, lat, 'BYRADIUS', radiusM, 'm', 'ASC', 'COUNT', limit * 3, 'WITHDIST')) as [string, string][];
    const cutoff = Date.now() - 60_000;
    const out: { id: string; distanceM: number }[] = [];
    for (const [id, dist] of raw) {
      const seen = await this.client.zscore(RedisService.ONLINE, id);
      if (seen && Number(seen) >= cutoff) out.push({ id, distanceM: Math.round(Number(dist)) });
      if (out.length >= limit) break;
    }
    return out;
  }

  onModuleDestroy() { this.client.disconnect(); this.sub.disconnect(); }
}
