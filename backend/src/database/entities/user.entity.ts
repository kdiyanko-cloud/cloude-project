import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { ApprovalStatus, Role } from '../../common/enums';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'enum', enum: Role }) role: Role;
  @Column() name: string;
  @Column({ unique: true }) phone: string;
  @Column({ type: 'varchar', nullable: true, unique: true }) email: string | null;
  @Column({ name: 'password_hash' }) passwordHash: string;
  @Column({ name: 'approval_status', type: 'enum', enum: ApprovalStatus, default: ApprovalStatus.PENDING })
  approvalStatus: ApprovalStatus;
  @Column({ name: 'restaurant_id', type: 'uuid', nullable: true }) restaurantId: string | null;
  @Column({ type: 'varchar', nullable: true }) vehicle: string | null;
  @Column({ name: 'is_online', default: false }) isOnline: boolean;
  @Column({ name: 'refresh_token_hash', type: 'varchar', nullable: true }) refreshTokenHash: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}
