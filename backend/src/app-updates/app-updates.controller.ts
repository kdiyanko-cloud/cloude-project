import { Body, Controller, Get, Param, Patch, Post, Put, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsBoolean, IsEnum, IsInt, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';
import { Request, Response } from 'express';
import { AppCommandType, AppKind, Role } from '../common/enums';
import { AuthUser, CurrentUser, Public, Roles } from '../common/roles.decorator';
import { AppUpdatesService } from './app-updates.service';

class PatchReleaseDto {
  @IsOptional() @IsInt() @Min(0) @Max(100) rolloutPercent?: number;
  @IsOptional() @IsInt() @Min(0) minSupportedVersionCode?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsString() releaseNotes?: string;
}
class CommandDto {
  @IsEnum(AppCommandType) command: AppCommandType;
  @IsOptional() @IsString() deviceId?: string;
}
class DeviceDto {
  @IsString() deviceId: string;
  @IsInt() versionCode: number;
  @IsString() versionName: string;
  @IsOptional() @IsString() model?: string;
  @IsOptional() @IsString() osVersion?: string;
}

const baseUrl = (req: Request) => process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get('host')}`;
const appOf = (s: string) => s.toUpperCase() as AppKind;

/** Folosite de aplicațiile Android și de Admin ca să afle de versiuni noi și configurare. */
@Controller('api/v1/apps')
export class AppsClientController {
  constructor(private readonly svc: AppUpdatesService) {}

  /** Public: aplicația verifică actualizarea chiar înainte de login (ecran de blocare dacă e obligatorie). */
  @Public() @Get(':app/update')
  update(@Param('app') app: string, @Query('versionCode') vc: string, @Query('deviceId') deviceId: string, @Req() req: Request) {
    return this.svc.checkUpdate(appOf(app), Number(vc) || 0, deviceId ?? '', baseUrl(req));
  }

  @Public() @Get(':app/config')
  config(@Param('app') app: string) { return this.svc.getConfig(appOf(app)); }

  /** Fișierul se descarcă fără token (APK-ul e semnat și are SHA-256; tokenul poate expira în timpul descărcării). */
  @Public() @Get('releases/:id/download')
  async download(@Param('id') id: string, @Res() res: Response) {
    const { release, stream } = await this.svc.fileOf(id);
    res.setHeader('Content-Type', release.app === AppKind.ADMIN ? 'application/vnd.microsoft.portable-executable' : 'application/vnd.android.package-archive');
    res.setHeader('Content-Length', release.sizeBytes);
    res.setHeader('Content-Disposition', `attachment; filename="${release.fileName}"`);
    stream.pipe(res);
  }

  @Post('devices')
  async register(@CurrentUser() u: AuthUser, @Body() b: DeviceDto, @Req() req: Request) {
    const app = appOf(String(req.headers['x-app'] ?? u.role)) ;
    await this.svc.registerDevice({ deviceId: b.deviceId, app, userId: u.id, versionCode: b.versionCode, versionName: b.versionName, model: b.model ?? '', osVersion: b.osVersion ?? '' });
    return { ok: true };
  }
}

/** Secțiunea „Actualizări” din aplicația Admin. */
@Controller('api/v1/admin')
@Roles(Role.ADMIN)
export class AppUpdatesAdminController {
  constructor(private readonly svc: AppUpdatesService) {}

  @Get('releases') list(@Query('app') app?: string) { return this.svc.listReleases(app ? appOf(app) : undefined); }

  @Post('releases')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 300 * 1024 * 1024 } }))
  publish(
    @CurrentUser() u: AuthUser,
    @UploadedFile() file: Express.Multer.File,
    @Body() b: { app: string; versionCode: string; versionName: string; releaseNotes?: string; minSupportedVersionCode?: string; rolloutPercent?: string },
  ) {
    return this.svc.publish({
      app: appOf(b.app), versionCode: Number(b.versionCode), versionName: b.versionName, releaseNotes: b.releaseNotes ?? '',
      minSupportedVersionCode: Number(b.minSupportedVersionCode ?? 0), rolloutPercent: Number(b.rolloutPercent ?? 100),
      fileName: file.originalname, buffer: file.buffer,
    }, u.id);
  }

  @Patch('releases/:id') patch(@Param('id') id: string, @Body() b: PatchReleaseDto) { return this.svc.update(id, b); }
  @Post('releases/:id/force') force(@Param('id') id: string) { return this.svc.force(id); }

  @Get('remote-config/:app') getConfig(@Param('app') app: string) { return this.svc.getConfig(appOf(app)); }
  @Put('remote-config/:app') setConfig(@CurrentUser() u: AuthUser, @Param('app') app: string, @Body() b: Record<string, unknown>) { return this.svc.setConfig(appOf(app), b, u.id); }

  @Post('apps/:app/commands') command(@Param('app') app: string, @Body() b: CommandDto) { return this.svc.command(appOf(app), b.command, b.deviceId); }

  @Get('devices') devices(@Query('app') app?: string) { return this.svc.deviceList(app ? appOf(app) : undefined); }
  @Get('devices/distribution') distribution() { return this.svc.distribution(); }
}
