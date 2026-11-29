import { Injectable } from '@nestjs/common';
import { Voucher, VoucherType } from '../database/entities/voucher.entity';
import { PricingSettings } from '../database/entities/pricing-settings.entity';

export interface PriceBreakdown {
  subtotalMinor: number;
  deliveryFeeMinor: number;
  serviceFeeMinor: number;
  discountMinor: number;
  totalMinor: number;
}

export interface VoucherCheck { ok: boolean; reason?: string; discountMinor: number }

/**
 * Tot calculul de preț se face aici, pe server. Clientul trimite doar produse și cantități;
 * orice sumă venită din client este ignorată.
 */
@Injectable()
export class PricingService {
  deliveryFee(s: PricingSettings, distanceMeters: number): number {
    const km = distanceMeters / 1000;
    const extraKm = Math.max(0, km - Number(s.freeKm));
    return s.baseFeeMinor + Math.round(extraKm * s.perKmMinor);
  }

  courierEarning(s: PricingSettings, pickupMeters: number, dropoffMeters: number): number {
    const km = (pickupMeters + dropoffMeters) / 1000;
    return s.courierBaseMinor + Math.round(km * s.courierPerKmMinor);
  }

  checkVoucher(v: Voucher | null, subtotalMinor: number, restaurantId: string, now = new Date()): VoucherCheck {
    const no = (reason: string): VoucherCheck => ({ ok: false, reason, discountMinor: 0 });
    if (!v || !v.isActive) return no('VOUCHER_INVALID');
    if (v.validFrom && now < v.validFrom) return no('VOUCHER_NOT_STARTED');
    if (v.validTo && now > v.validTo) return no('VOUCHER_EXPIRED');
    if (v.maxUses != null && v.usedCount >= v.maxUses) return no('VOUCHER_EXHAUSTED');
    if (v.restaurantId && v.restaurantId !== restaurantId) return no('VOUCHER_WRONG_RESTAURANT');
    if (subtotalMinor < v.minOrderMinor) return no('VOUCHER_MIN_ORDER');
    let d = v.type === VoucherType.PERCENT ? Math.floor((subtotalMinor * v.value) / 100) : v.value;
    if (v.maxDiscountMinor != null) d = Math.min(d, v.maxDiscountMinor);
    return { ok: true, discountMinor: Math.min(d, subtotalMinor) };
  }

  breakdown(s: PricingSettings, subtotalMinor: number, distanceMeters: number, discountMinor: number): PriceBreakdown {
    const deliveryFeeMinor = this.deliveryFee(s, distanceMeters);
    const serviceFeeMinor = Math.round((subtotalMinor * Number(s.serviceFeePercent)) / 100);
    const totalMinor = Math.max(0, subtotalMinor + deliveryFeeMinor + serviceFeeMinor - discountMinor);
    return { subtotalMinor, deliveryFeeMinor, serviceFeeMinor, discountMinor, totalMinor };
  }
}
