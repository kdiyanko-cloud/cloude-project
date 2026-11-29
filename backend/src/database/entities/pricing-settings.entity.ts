import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/** Un singur rând (id = 1) cu tarifele globale, editabil din Admin. */
@Entity('pricing_settings')
export class PricingSettings {
  @PrimaryColumn({ type: 'int', default: 1 }) id: number;
  @Column({ name: 'base_fee_minor', type: 'int', default: 699 }) baseFeeMinor: number;
  @Column({ name: 'per_km_minor', type: 'int', default: 150 }) perKmMinor: number;
  @Column({ name: 'free_km', type: 'numeric', precision: 4, scale: 1, default: 2 }) freeKm: string;
  @Column({ name: 'min_order_minor', type: 'int', default: 3000 }) minOrderMinor: number;
  @Column({ name: 'service_fee_percent', type: 'numeric', precision: 5, scale: 2, default: 0 }) serviceFeePercent: string;
  @Column({ name: 'default_commission_percent', type: 'numeric', precision: 5, scale: 2, default: 20 }) defaultCommissionPercent: string;
  @Column({ name: 'courier_base_minor', type: 'int', default: 900 }) courierBaseMinor: number;
  @Column({ name: 'courier_per_km_minor', type: 'int', default: 180 }) courierPerKmMinor: number;
  @Column({ name: 'max_delivery_km', type: 'numeric', precision: 4, scale: 1, default: 8 }) maxDeliveryKm: string;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
}
