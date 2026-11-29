import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { AppKind } from '../../common/enums';

@Entity('remote_config')
export class RemoteConfig {
  @PrimaryColumn({ type: 'enum', enum: AppKind }) app: AppKind;
  @PrimaryColumn() key: string;
  @Column({ type: 'jsonb' }) value: unknown;
  @Column({ name: 'updated_by', type: 'uuid', nullable: true }) updatedBy: string | null;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
}
