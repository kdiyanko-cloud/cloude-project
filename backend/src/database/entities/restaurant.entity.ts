import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { ApprovalStatus } from '../../common/enums';
import { GeoPoint } from '../../common/geo';

@Entity('restaurants')
export class Restaurant {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() name: string;
  @Column() address: string;
  @Column({ type: 'geography', spatialFeatureType: 'Point', srid: 4326 }) location: GeoPoint;
  /** Zona de livrare; null = rază implicită de 5 km. */
  @Column({ name: 'delivery_zone', type: 'geography', spatialFeatureType: 'Polygon', srid: 4326, nullable: true })
  deliveryZone: object | null;
  @Column({ name: 'is_open', default: false }) isOpen: boolean;
  @Column({ name: 'approval_status', type: 'enum', enum: ApprovalStatus, default: ApprovalStatus.PENDING })
  approvalStatus: ApprovalStatus;
  @Column({ name: 'commission_percent', type: 'numeric', precision: 5, scale: 2, default: 20 }) commissionPercent: string;
  @Column({ name: 'image_url', type: 'varchar', nullable: true }) imageUrl: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}
