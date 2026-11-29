import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { GeoPoint } from '../../common/geo';

@Entity('courier_locations')
@Index(['courierId', 'recordedAt'])
export class CourierLocation {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'courier_id', type: 'uuid' }) courierId: string;
  @Column({ type: 'geography', spatialFeatureType: 'Point', srid: 4326 }) location: GeoPoint;
  @Column({ type: 'real', nullable: true }) heading: number | null;
  @Column({ type: 'real', nullable: true }) speed: number | null;
  @Column({ type: 'real', nullable: true }) accuracy: number | null;
  @Column({ name: 'order_id', type: 'uuid', nullable: true }) orderId: string | null;
  @Column({ name: 'recorded_at', type: 'timestamptz' }) recordedAt: Date;
}
