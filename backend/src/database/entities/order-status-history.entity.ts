import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { OrderStatus } from '../../common/enums';

@Entity('order_status_history')
export class OrderStatusHistory {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index() @Column({ name: 'order_id', type: 'uuid' }) orderId: string;
  @Column({ name: 'from_status', type: 'enum', enum: OrderStatus, nullable: true }) fromStatus: OrderStatus | null;
  @Column({ name: 'to_status', type: 'enum', enum: OrderStatus }) toStatus: OrderStatus;
  @Column() actor: string;
  @Column({ name: 'actor_id', type: 'uuid', nullable: true }) actorId: string | null;
  @Column({ type: 'varchar', nullable: true }) reason: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}
