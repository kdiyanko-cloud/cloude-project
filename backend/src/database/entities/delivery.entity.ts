import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { DeliveryStatus } from '../../common/enums';

/** O ofertă/livrare pentru un curier. O comandă poate avea mai multe (refuzate, expirate), dar una singură ACCEPTED. */
@Entity('deliveries')
export class Delivery {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index() @Column({ name: 'order_id', type: 'uuid' }) orderId: string;
  @Index() @Column({ name: 'courier_id', type: 'uuid' }) courierId: string;
  @Column({ type: 'enum', enum: DeliveryStatus, default: DeliveryStatus.OFFERED }) status: DeliveryStatus;
  @CreateDateColumn({ name: 'offered_at', type: 'timestamptz' }) offeredAt: Date;
  @Column({ name: 'expires_at', type: 'timestamptz' }) expiresAt: Date;
  @Column({ name: 'responded_at', type: 'timestamptz', nullable: true }) respondedAt: Date | null;
  @Column({ name: 'pickup_distance_meters', type: 'int' }) pickupDistanceMeters: number;
  @Column({ name: 'dropoff_distance_meters', type: 'int' }) dropoffDistanceMeters: number;
  @Column({ name: 'courier_earning_minor', type: 'int' }) courierEarningMinor: number;
  @Column({ name: 'tip_minor', type: 'int', default: 0 }) tipMinor: number;
  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true }) completedAt: Date | null;
}
