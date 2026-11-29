import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DeviceSession } from '../database/entities';
import { RealtimeGateway } from './realtime.gateway';

@Global()
@Module({ imports: [TypeOrmModule.forFeature([DeviceSession])], providers: [RealtimeGateway], exports: [RealtimeGateway] })
export class RealtimeModule {}
