export const ROLES = ['ADMIN', 'RESTAURANT', 'COURIER', 'CUSTOMER'] as const;
export type Role = (typeof ROLES)[number];
/** Actorul unei tranziții: un rol sau sistemul însuși (dispecerat, temporizatoare). */
export type Actor = Role | 'SYSTEM';

export const ORDER_STATUSES = ['CREATED', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'ASSIGNED', 'PICKED_UP', 'DELIVERING', 'DELIVERED', 'REJECTED', 'CANCELLED'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type DeliveryStatus = 'OFFERED' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED' | 'PICKED_UP' | 'DELIVERED' | 'CANCELLED';
export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export const APP_KINDS = ['CUSTOMER', 'COURIER', 'RESTAURANT', 'ADMIN'] as const;
export type AppKind = (typeof APP_KINDS)[number];
export const APP_COMMANDS = ['CHECK_UPDATE', 'LOGOUT', 'RELOAD_CONFIG', 'MAINTENANCE'] as const;
export type AppCommandType = (typeof APP_COMMANDS)[number];

export const PREP_MINUTES_ALLOWED = [10, 15, 20, 30];

export type EventType =
  | 'hello' | 'ping' | 'pong' | 'ack' | 'error'
  | 'order.created' | 'order.updated'
  | 'offer.new' | 'offer.expired'
  | 'location.update' | 'courier.location' | 'courier.presence'
  | 'app.update_available' | 'app.config_changed' | 'app.command';

export const rooms = {
  restaurant: (id: string) => `restaurant:${id}`,
  courier: (id: string) => `courier:${id}`,
  customer: (id: string) => `customer:${id}`,
  admins: 'admins',
  app: (app: string) => `app:${app}`,
  device: (id: string) => `device:${id}`,
};

export interface AuthUser { id: string; role: Role; restaurantId: string | null }
