import { Column, Entity, Index, PrimaryColumn } from 'typeorm';
import { AppKind } from '../../common/enums';

/** Ultima stare cunoscută a fiecărui dispozitiv: ce aplicație, ce versiune, cine e logat. */
@Entity('device_sessions')
export class DeviceSession {
  @PrimaryColumn({ name: 'device_id' }) deviceId: string;
  @Index() @Column({ type: 'enum', enum: AppKind }) app: AppKind;
  @Column({ name: 'user_id', type: 'uuid', nullable: true }) userId: string | null;
  @Column({ name: 'version_code', type: 'int', default: 0 }) versionCode: number;
  @Column({ name: 'version_name', default: '' }) versionName: string;
  @Column({ default: '' }) model: string;
  @Column({ name: 'os_version', default: '' }) osVersion: string;
  @Column({ default: false }) online: boolean;
  @Column({ name: 'last_seen_at', type: 'timestamptz' }) lastSeenAt: Date;
}
