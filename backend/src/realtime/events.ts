/** Contractul WebSocket. Același set de tipuri există în Kotlin (core/Models.kt) și C# (Models/Events.cs). */
export type EventType =
  | 'hello' | 'ping' | 'pong' | 'ack' | 'error'
  | 'order.created' | 'order.updated'
  | 'offer.new' | 'offer.expired'
  | 'location.update' | 'courier.location' | 'courier.presence'
  | 'app.update_available' | 'app.config_changed' | 'app.command';

export interface Envelope<T = unknown> {
  type: EventType;
  id: string;
  ts: string;
  data: T;
}

export const envelope = <T>(type: EventType, data: T): Envelope<T> => ({
  type,
  id: 'evt_' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36),
  ts: new Date().toISOString(),
  data,
});

export const rooms = {
  restaurant: (id: string) => `restaurant:${id}`,
  courier: (id: string) => `courier:${id}`,
  customer: (id: string) => `customer:${id}`,
  admins: 'admins',
  app: (app: string) => `app:${app}`,
  device: (id: string) => `device:${id}`,
};
