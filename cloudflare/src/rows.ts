import type { AppKind, ApprovalStatus, DeliveryStatus, OrderStatus, Role } from './enums';
import { toBool } from './http';

/* ---------- rânduri brute din D1 (snake_case) ---------- */
export interface UserRow {
  id: string; role: Role; name: string; phone: string; email: string | null; password_hash: string;
  approval_status: ApprovalStatus; restaurant_id: string | null; vehicle: string | null; is_online: number;
  refresh_token_hash: string | null; created_at: string;
}
export interface RestaurantRow {
  id: string; name: string; address: string; lat: number; lng: number; is_open: number;
  approval_status: ApprovalStatus; commission_percent: number; image_url: string | null; created_at: string;
}
export interface OrderRow {
  id: string; short_code: number; restaurant_id: string; customer_id: string; courier_id: string | null; status: OrderStatus;
  subtotal_minor: number; delivery_fee_minor: number; service_fee_minor: number; discount_minor: number; total_minor: number;
  voucher_code: string | null; prep_minutes: number | null; reject_reason: string | null; cancel_reason: string | null;
  customer_note: string | null; dropoff_address: string; dropoff_lat: number; dropoff_lng: number; distance_meters: number;
  created_at: string; updated_at: string; accepted_at: string | null; ready_at: string | null; picked_up_at: string | null;
  delivered_at: string | null; version: number;
}
export interface ItemRow { id: string; order_id: string; menu_item_id: string; name_snapshot: string; unit_price_minor: number; quantity: number; note: string | null }
export interface DeliveryRow {
  id: string; order_id: string; courier_id: string; status: DeliveryStatus; offered_at: string; expires_at: string;
  responded_at: string | null; pickup_distance_meters: number; dropoff_distance_meters: number; courier_earning_minor: number;
  tip_minor: number; completed_at: string | null;
}

/* ---------- obiecte camelCase pe care le văd aplicațiile ---------- */
export interface Settings {
  id: number; baseFeeMinor: number; perKmMinor: number; freeKm: number; minOrderMinor: number; serviceFeePercent: number;
  defaultCommissionPercent: number; courierBaseMinor: number; courierPerKmMinor: number; maxDeliveryKm: number; updatedAt: string;
}
export const settingsDto = (r: Record<string, any>): Settings => ({
  id: r.id, baseFeeMinor: r.base_fee_minor, perKmMinor: r.per_km_minor, freeKm: Number(r.free_km), minOrderMinor: r.min_order_minor,
  serviceFeePercent: Number(r.service_fee_percent), defaultCommissionPercent: Number(r.default_commission_percent),
  courierBaseMinor: r.courier_base_minor, courierPerKmMinor: r.courier_per_km_minor, maxDeliveryKm: Number(r.max_delivery_km), updatedAt: r.updated_at,
});

export interface Voucher {
  id: string; code: string; type: 'PERCENT' | 'FIXED'; value: number; maxDiscountMinor: number | null; minOrderMinor: number;
  maxUses: number | null; usedCount: number; restaurantId: string | null; validFrom: string | null; validTo: string | null;
  isActive: boolean; createdAt: string;
}
export const voucherDto = (r: Record<string, any>): Voucher => ({
  id: r.id, code: r.code, type: r.type, value: r.value, maxDiscountMinor: r.max_discount_minor, minOrderMinor: r.min_order_minor,
  maxUses: r.max_uses, usedCount: r.used_count, restaurantId: r.restaurant_id, validFrom: r.valid_from, validTo: r.valid_to,
  isActive: toBool(r.is_active), createdAt: r.created_at,
});

export const menuItemDto = (r: Record<string, any>) => ({
  id: r.id, restaurantId: r.restaurant_id, name: r.name, description: r.description, priceMinor: r.price_minor, category: r.category, isAvailable: toBool(r.is_available),
});

export const deliveryDto = (r: DeliveryRow) => ({
  id: r.id, orderId: r.order_id, courierId: r.courier_id, status: r.status, offeredAt: r.offered_at, expiresAt: r.expires_at,
  respondedAt: r.responded_at, pickupDistanceMeters: r.pickup_distance_meters, dropoffDistanceMeters: r.dropoff_distance_meters,
  courierEarningMinor: r.courier_earning_minor, tipMinor: r.tip_minor, completedAt: r.completed_at,
});

export const orderDto = (o: OrderRow, items: ItemRow[]) => ({
  id: o.id,
  shortCode: o.short_code,
  status: o.status,
  restaurantId: o.restaurant_id,
  customerId: o.customer_id,
  courierId: o.courier_id,
  items: items.map((i) => ({ menuItemId: i.menu_item_id, name: i.name_snapshot, unitPriceMinor: i.unit_price_minor, quantity: i.quantity, note: i.note })),
  subtotalMinor: o.subtotal_minor,
  deliveryFeeMinor: o.delivery_fee_minor,
  discountMinor: o.discount_minor,
  totalMinor: o.total_minor,
  prepMinutes: o.prep_minutes,
  rejectReason: o.reject_reason,
  customerNote: o.customer_note,
  dropoffAddress: o.dropoff_address,
  dropoffLat: o.dropoff_lat,
  dropoffLng: o.dropoff_lng,
  createdAt: o.created_at,
  acceptedAt: o.accepted_at,
  readyAt: o.ready_at,
  pickedUpAt: o.picked_up_at,
  deliveredAt: o.delivered_at,
});
export type OrderDto = ReturnType<typeof orderDto>;

export const releaseDto = (r: Record<string, any>) => ({
  id: r.id, app: r.app as AppKind, versionCode: r.version_code, versionName: r.version_name, channel: r.channel, fileName: r.file_name,
  sha256: r.sha256, sizeBytes: r.size_bytes, releaseNotes: r.release_notes, minSupportedVersionCode: r.min_supported_version_code,
  rolloutPercent: r.rollout_percent, isActive: toBool(r.is_active), createdBy: r.created_by, createdAt: r.created_at,
  hosting: r.external_url ? 'EXTERNAL' : 'R2',
});

export const deviceDto = (r: Record<string, any>) => ({
  deviceId: r.device_id, app: r.app as AppKind, userId: r.user_id, versionCode: r.version_code, versionName: r.version_name,
  model: r.model, osVersion: r.os_version, online: toBool(r.online), lastSeenAt: r.last_seen_at,
});
