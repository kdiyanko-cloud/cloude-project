import type { Voucher } from './rows';
import type { Settings } from './rows';

export interface PriceBreakdown { subtotalMinor: number; deliveryFeeMinor: number; serviceFeeMinor: number; discountMinor: number; totalMinor: number }
export interface VoucherCheck { ok: boolean; reason?: string; discountMinor: number }

/** Tot calculul de preț se face aici, pe server. Orice sumă venită din client este ignorată. */
export function deliveryFee(s: Settings, distanceMeters: number): number {
  const km = distanceMeters / 1000;
  const extraKm = Math.max(0, km - s.freeKm);
  return s.baseFeeMinor + Math.round(extraKm * s.perKmMinor);
}

export function courierEarning(s: Settings, pickupMeters: number, dropoffMeters: number): number {
  const km = (pickupMeters + dropoffMeters) / 1000;
  return s.courierBaseMinor + Math.round(km * s.courierPerKmMinor);
}

export function checkVoucher(v: Voucher | null, subtotalMinor: number, restaurantId: string, now = new Date()): VoucherCheck {
  const no = (reason: string): VoucherCheck => ({ ok: false, reason, discountMinor: 0 });
  if (!v || !v.isActive) return no('VOUCHER_INVALID');
  if (v.validFrom && now < new Date(v.validFrom)) return no('VOUCHER_NOT_STARTED');
  if (v.validTo && now > new Date(v.validTo)) return no('VOUCHER_EXPIRED');
  if (v.maxUses != null && v.usedCount >= v.maxUses) return no('VOUCHER_EXHAUSTED');
  if (v.restaurantId && v.restaurantId !== restaurantId) return no('VOUCHER_WRONG_RESTAURANT');
  if (subtotalMinor < v.minOrderMinor) return no('VOUCHER_MIN_ORDER');
  let d = v.type === 'PERCENT' ? Math.floor((subtotalMinor * v.value) / 100) : v.value;
  if (v.maxDiscountMinor != null) d = Math.min(d, v.maxDiscountMinor);
  return { ok: true, discountMinor: Math.min(d, subtotalMinor) };
}

export function breakdown(s: Settings, subtotalMinor: number, distanceMeters: number, discountMinor: number): PriceBreakdown {
  const deliveryFeeMinor = deliveryFee(s, distanceMeters);
  const serviceFeeMinor = Math.round((subtotalMinor * s.serviceFeePercent) / 100);
  const totalMinor = Math.max(0, subtotalMinor + deliveryFeeMinor + serviceFeeMinor - discountMinor);
  return { subtotalMinor, deliveryFeeMinor, serviceFeeMinor, discountMinor, totalMinor };
}
