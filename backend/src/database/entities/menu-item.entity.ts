import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity('menu_items')
export class MenuItem {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index() @Column({ name: 'restaurant_id', type: 'uuid' }) restaurantId: string;
  @Column() name: string;
  @Column({ default: '' }) description: string;
  /** Preț în bani (1 leu = 100). */
  @Column({ name: 'price_minor', type: 'int' }) priceMinor: number;
  @Column({ default: 'Altele' }) category: string;
  @Column({ name: 'is_available', default: true }) isAvailable: boolean;
}
