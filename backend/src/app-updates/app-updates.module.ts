import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppRelease, DeviceSession, RemoteConfig } from '../database/entities';
import { AppUpdatesService } from './app-updates.service';
import { AppsClientController, AppUpdatesAdminController } from './app-updates.controller';

@Module({
  imports: [TypeOrmModule.forFeature([AppRelease, RemoteConfig, DeviceSession])],
  controllers: [AppsClientController, AppUpdatesAdminController],
  providers: [AppUpdatesService],
  exports: [AppUpdatesService],
})
export class AppUpdatesModule {}
