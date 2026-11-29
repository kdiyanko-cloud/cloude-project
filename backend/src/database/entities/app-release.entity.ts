import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { AppKind } from '../../common/enums';

@Entity('app_releases')
@Index(['app', 'versionCode'], { unique: true })
export class AppRelease {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'enum', enum: AppKind }) app: AppKind;
  @Column({ name: 'version_code', type: 'int' }) versionCode: number;
  @Column({ name: 'version_name' }) versionName: string;
  @Column({ default: 'stable' }) channel: string;
  @Column({ name: 'file_name' }) fileName: string;
  @Column({ name: 'storage_path' }) storagePath: string;
  @Column() sha256: string;
  @Column({ name: 'size_bytes', type: 'bigint' }) sizeBytes: string;
  @Column({ name: 'release_notes', default: '' }) releaseNotes: string;
  /** Sub acest versionCode, aplicația blochează utilizarea până la actualizare. */
  @Column({ name: 'min_supported_version_code', type: 'int', default: 0 }) minSupportedVersionCode: number;
  @Column({ name: 'rollout_percent', type: 'int', default: 100 }) rolloutPercent: number;
  @Column({ name: 'is_active', default: true }) isActive: boolean;
  @Column({ name: 'created_by', type: 'uuid', nullable: true }) createdBy: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}
