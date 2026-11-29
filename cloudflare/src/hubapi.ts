import type { EventType } from './enums';
import type { Env } from './env';

export interface CourierPos { id: string; lat: number; lng: number; seenAt: number }

/** Ce poate cere restul aplicației de la hub-ul de timp real. În Worker merge prin RPC, în Durable Object e apel direct. */
export interface HubApi {
  emit(rooms: string | string[], type: EventType, data: unknown): Promise<void>;
  nearbyCouriers(lat: number, lng: number, radiusM: number, limit?: number): Promise<{ id: string; distanceM: number }[]>;
  courierPositions(): Promise<CourierPos[]>;
  /** Cere hub-ului să verifice din nou ofertele și comenzile fără curier (programează o alarmă). */
  kick(): Promise<void>;
}

export interface Ctx { env: Env; db: D1Database; hub: HubApi }

export function remoteHub(env: Env): HubApi {
  const stub = () => env.HUB.get(env.HUB.idFromName('main'));
  return {
    emit: (rooms, type, data) => stub().emit(Array.isArray(rooms) ? rooms : [rooms], type, data),
    nearbyCouriers: (lat, lng, r, limit = 10) => stub().nearbyCouriers(lat, lng, r, limit),
    courierPositions: () => stub().courierPositions(),
    kick: () => stub().kick(),
  };
}

export const makeCtx = (env: Env): Ctx => ({ env, db: env.DB, hub: remoteHub(env) });
