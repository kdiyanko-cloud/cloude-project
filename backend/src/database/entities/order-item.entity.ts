import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { Order } from './order.entity';

@Entity('order_items')
export class OrderItem {
  @PrimaryGeneratedColumn('uuid') id: string;
  @ManyToOne(() => Order, (o) => o.items, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'order_id' }) order: Order;
  @Column({ name: 'menu_item_id', type: 'uuid' }) menuItemId: string;
  /** Numele și prețul de la momentul comenzii, ca istoricul să nu se schimbe dacă meniul se schimbă. */
  @Column({ name: 'name_snapshot' }) nameSnapshot: string;
  @Column({ name: 'unit_price_minor', type: 'int' }) unitPriceMinor: number;
  @Column({ type: 'int' }) quantity: number;
  @Column({ type: 'varchar', nullable: true }) note: string | null;
}
