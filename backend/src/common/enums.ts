export enum Role {
  ADMIN = 'ADMIN',
  RESTAURANT = 'RESTAURANT',
  COURIER = 'COURIER',
  CUSTOMER = 'CUSTOMER',
}

/** Actorul unei tranziții: un rol sau sistemul însuși (dispecerat, temporizatoare). */
export type Actor = Role | 'SYSTEM';

export enum OrderStatus {
  CREATED = 'CREATED',
  ACCEPTED = 'ACCEPTED',
  PREPARING = 'PREPARING',
  READY_FOR_PICKUP = 'READY_FOR_PICKUP',
  ASSIGNED = 'ASSIGNED',
  PICKED_UP = 'PICKED_UP',
  DELIVERING = 'DELIVERING',
  DELIVERED = 'DELIVERED',
  REJECTED = 'REJECTED',
  CANCELLED = 'CANCELLED',
}

export enum DeliveryStatus {
  OFFERED = 'OFFERED',
  ACCEPTED = 'ACCEPTED',
  DECLINED = 'DECLINED',
  EXPIRED = 'EXPIRED',
  PICKED_UP = 'PICKED_UP',
  DELIVERED = 'DELIVERED',
  CANCELLED = 'CANCELLED',
}

export enum ApprovalStatus {
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
}

export enum AppKind {
  CUSTOMER = 'CUSTOMER',
  COURIER = 'COURIER',
  RESTAURANT = 'RESTAURANT',
  ADMIN = 'ADMIN',
}

export enum AppCommandType {
  CHECK_UPDATE = 'CHECK_UPDATE',
  LOGOUT = 'LOGOUT',
  RELOAD_CONFIG = 'RELOAD_CONFIG',
  MAINTENANCE = 'MAINTENANCE',
}

export const PREP_MINUTES_ALLOWED = [10, 15, 20, 30] as const;
