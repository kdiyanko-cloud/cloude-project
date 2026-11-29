import { OrderStateMachine as M } from '../src/orders/order-state-machine';
import { OrderStatus as S, Role } from '../src/common/enums';
import { PricingService } from '../src/orders/pricing.service';
import { Voucher, VoucherType } from '../src/database/entities/voucher.entity';
import { PricingSettings } from '../src/database/entities/pricing-settings.entity';

describe('OrderStateMachine', () => {
  it('restaurantul poate accepta o comandă nouă', () => {
    expect(() => M.assertTransition(S.CREATED, S.ACCEPTED, Role.RESTAURANT)).not.toThrow();
  });
  it('curierul nu poate accepta comanda în locul restaurantului', () => {
    expect(() => M.assertTransition(S.CREATED, S.ACCEPTED, Role.COURIER)).toThrow();
  });
  it('respingerea cere motiv', () => {
    expect(() => M.assertTransition(S.CREATED, S.REJECTED, Role.RESTAURANT)).toThrow(/Motivul|REASON/);
    expect(() => M.assertTransition(S.CREATED, S.REJECTED, Role.RESTAURANT, 'Stoc epuizat')).not.toThrow();
  });
  it('nu se sare peste stări', () => {
    expect(() => M.assertTransition(S.PREPARING, S.DELIVERED, Role.COURIER)).toThrow();
    expect(() => M.assertTransition(S.READY_FOR_PICKUP, S.PICKED_UP, Role.COURIER)).toThrow();
  });
  it('stările finale nu mai au tranziții', () => {
    for (const s of [S.DELIVERED, S.REJECTED, S.CANCELLED]) {
      for (const a of [Role.ADMIN, Role.RESTAURANT, Role.COURIER, 'SYSTEM' as const]) {
        expect(M.allowedNext(s, a)).toEqual([]);
      }
    }
  });
  it('ASSIGNED vine doar de la sistem', () => {
    expect(M.allowedNext(S.READY_FOR_PICKUP, Role.ADMIN)).toEqual([S.CANCELLED]);
    expect(M.allowedNext(S.READY_FOR_PICKUP, 'SYSTEM')).toEqual([S.ASSIGNED]);
  });
  it('doar timpii 10/15/20/30 sunt acceptați', () => {
    expect(() => M.assertPrepMinutes(15)).not.toThrow();
    expect(() => M.assertPrepMinutes(17)).toThrow();
    expect(() => M.assertPrepMinutes(undefined)).toThrow();
  });
});

describe('PricingService', () => {
  const svc = new PricingService();
  const settings = { baseFeeMinor: 699, perKmMinor: 150, freeKm: '2', serviceFeePercent: '0', courierBaseMinor: 900, courierPerKmMinor: 180 } as PricingSettings;
  it('taxa de livrare: bază + km peste pragul gratuit', () => {
    expect(svc.deliveryFee(settings, 1500)).toBe(699);
    expect(svc.deliveryFee(settings, 4000)).toBe(699 + 300);
  });
  it('voucher procentual cu plafon', () => {
    const v = { isActive: true, type: VoucherType.PERCENT, value: 20, maxDiscountMinor: 1000, minOrderMinor: 0, usedCount: 0, maxUses: null, restaurantId: null } as Voucher;
    expect(svc.checkVoucher(v, 8000, 'r1').discountMinor).toBe(1000);
    expect(svc.checkVoucher(v, 2000, 'r1').discountMinor).toBe(400);
  });
  it('voucher expirat este refuzat', () => {
    const v = { isActive: true, type: VoucherType.FIXED, value: 500, validTo: new Date('2020-01-01'), minOrderMinor: 0, usedCount: 0 } as Voucher;
    expect(svc.checkVoucher(v, 5000, 'r1').reason).toBe('VOUCHER_EXPIRED');
  });
  it('totalul nu poate fi negativ', () => {
    expect(svc.breakdown(settings, 1000, 1000, 5000).totalMinor).toBe(0);
  });
});
