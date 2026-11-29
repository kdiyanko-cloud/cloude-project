import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export enum VoucherType { PERCENT = 'PERCENT', FIXED = 'FIXED' }

@Entity('vouchers')
export class Voucher {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ unique: true }) code: string;
  @Column({ type: 'enum', enum: VoucherType }) type: VoucherType;
  /** PERCENT: 1–100; FIXED: bani. */
  @Column({ type: 'int' }) value: number;
  @Column({ name: 'max_discount_minor', type: 'int', nullable: true }) maxDiscountMinor: number | null;
  @Column({ name: 'min_order_minor', type: 'int', default: 0 }) minOrderMinor: number;
  @Column({ name: 'max_uses', type: 'int', nullable: true }) maxUses: number | null;
  @Column({ name: 'used_count', type: 'int', default: 0 }) usedCount: number;
  @Column({ name: 'restaurant_id', type: 'uuid', nullable: true }) restaurantId: string | null;
  @Column({ name: 'valid_from', type: 'timestamptz', nullable: true }) validFrom: Date | null;
  @Column({ name: 'valid_to', type: 'timestamptz', nullable: true }) validTo: Date | null;
  @Column({ name: 'is_active', default: true }) isActive: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}
