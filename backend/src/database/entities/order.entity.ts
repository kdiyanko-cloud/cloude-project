import { Column, CreateDateColumn, Entity, Index, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn, VersionColumn } from 'typeorm';
import { OrderStatus } from '../../common/enums';
import { GeoPoint } from '../../common/geo';
import { OrderItem } from './order-item.entity';

@Entity('orders')
export class Order {
  @PrimaryGeneratedColumn('uuid') id: string;
  /** Cod scurt afișat pe ecrane (#4821). */
  @Column({ name: 'short_code', type: 'int', unique: true, generated: 'increment' }) shortCode: number;
  @Index() @Column({ name: 'restaurant_id', type: 'uuid' }) restaurantId: string;
  @Index() @Column({ name: 'customer_id', type: 'uuid' }) customerId: string;
  @Index() @Column({ name: 'courier_id', type: 'uuid', nullable: true }) courierId: string | null;
  @Index() @Column({ type: 'enum', enum: OrderStatus, default: OrderStatus.CREATED }) status: OrderStatus;
  @OneToMany(() => OrderItem, (i) => i.order, { cascade: true, eager: true }) items: OrderItem[];
  @Column({ name: 'subtotal_minor', type: 'int' }) subtotalMinor: number;
  @Column({ name: 'delivery_fee_minor', type: 'int' }) deliveryFeeMinor: number;
  @Column({ name: 'service_fee_minor', type: 'int', default: 0 }) serviceFeeMinor: number;
  @Column({ name: 'discount_minor', type: 'int', default: 0 }) discountMinor: number;
  @Column({ name: 'total_minor', type: 'int' }) totalMinor: number;
  @Column({ name: 'voucher_code', type: 'varchar', nullable: true }) voucherCode: string | null;
  @Column({ name: 'prep_minutes', type: 'int', nullable: true }) prepMinutes: number | null;
  @Column({ name: 'reject_reason', type: 'varchar', nullable: true }) rejectReason: string | null;
  @Column({ name: 'cancel_reason', type: 'varchar', nullable: true }) cancelReason: string | null;
  @Column({ name: 'customer_note', type: 'varchar', nullable: true }) customerNote: string | null;
  @Column({ name: 'dropoff_address' }) dropoffAddress: string;
  @Column({ name: 'dropoff_location', type: 'geography', spatialFeatureType: 'Point', srid: 4326 }) dropoffLocation: GeoPoint;
  @Column({ name: 'distance_meters', type: 'int' }) distanceMeters: number;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
  @Column({ name: 'accepted_at', type: 'timestamptz', nullable: true }) acceptedAt: Date | null;
  @Column({ name: 'ready_at', type: 'timestamptz', nullable: true }) readyAt: Date | null;
  @Column({ name: 'picked_up_at', type: 'timestamptz', nullable: true }) pickedUpAt: Date | null;
  @Column({ name: 'delivered_at', type: 'timestamptz', nullable: true }) deliveredAt: Date | null;
  @VersionColumn() version: number;
}
