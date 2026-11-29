import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createHash } from 'crypto';
import { createReadStream, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { AppCommandType, AppKind } from '../common/enums';
import { notFound } from '../common/errors';
import { AppRelease, DeviceSession, RemoteConfig } from '../database/entities';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { rooms } from '../realtime/events';

export interface UpdateInfo {
  available: boolean;
  mandatory: boolean;
  versionCode: number;
  versionName: string;
  releaseNotes: string;
  downloadUrl: string | null;
  sha256: string | null;
  sizeBytes: number;
  minSupportedVersionCode: number;
}

const DEFAULT_CONFIG: Record<AppKind, Record<string, unknown>> = {
  [AppKind.CUSTOMER]: { maintenance: false, maintenanceMessage: '' },
  [AppKind.COURIER]: { maintenance: false, maintenanceMessage: '', gpsIntervalMovingSec: 5, gpsIntervalIdleSec: 15, offerSeconds: 30 },
  [AppKind.RESTAURANT]: { maintenance: false, maintenanceMessage: '', alertRepeatSec: 8, alertVolume: 1.0, prepOptionsMin: [10, 15, 20, 30] },
  [AppKind.ADMIN]: { maintenance: false, maintenanceMessage: '' },
};

/** Procentul de lansare e stabil per dispozitiv: același deviceId cade mereu în aceeași găleată 0–99. */
export const rolloutBucket = (deviceId: string): number => createHash('sha256').update(deviceId).digest().readUInt16BE(0) % 100;

@Injectable()
export class AppUpdatesService {
  constructor(
    @InjectRepository(AppRelease) private readonly releases: Repository<AppRelease>,
    @InjectRepository(RemoteConfig) private readonly configs: Repository<RemoteConfig>,
    @InjectRepository(DeviceSession) private readonly devices: Repository<DeviceSession>,
    private readonly rt: RealtimeGateway,
  ) {}

  /** Ce versiune ar trebui să primească acest dispozitiv. */
  async checkUpdate(app: AppKind, currentVersionCode: number, deviceId: string, baseUrl: string): Promise<UpdateInfo> {
    const active = await this.releases.find({ where: { app, isActive: true }, order: { versionCode: 'DESC' } });
    const bucket = rolloutBucket(deviceId || 'anon');
    const eligible = active.find((r) => r.rolloutPercent > bucket);
    // minimul obligatoriu e cel mai mare minSupported dintre versiunile active (indiferent de lansare treptată)
    const minSupported = active.reduce((m, r) => Math.max(m, r.minSupportedVersionCode), 0);
    const none: UpdateInfo = { available: false, mandatory: currentVersionCode < minSupported, versionCode: currentVersionCode, versionName: '', releaseNotes: '', downloadUrl: null, sha256: null, sizeBytes: 0, minSupportedVersionCode: minSupported };
    if (!eligible || eligible.versionCode <= currentVersionCode) return none;
    return {
      available: true,
      mandatory: currentVersionCode < minSupported,
      versionCode: eligible.versionCode,
      versionName: eligible.versionName,
      releaseNotes: eligible.releaseNotes,
      downloadUrl: `${baseUrl}/api/v1/apps/releases/${eligible.id}/download`,
      sha256: eligible.sha256,
      sizeBytes: Number(eligible.sizeBytes),
      minSupportedVersionCode: minSupported,
    };
  }

  async publish(input: { app: AppKind; versionCode: number; versionName: string; releaseNotes: string; minSupportedVersionCode: number; rolloutPercent: number; fileName: string; buffer: Buffer }, adminId: string) {
    const ext = input.app === AppKind.ADMIN ? '.exe' : '.apk';
    if (!input.fileName.toLowerCase().endsWith(ext)) throw new BadRequestException({ code: 'BAD_FILE', message: `Fișierul trebuie să fie ${ext}` });
    if (!Number.isInteger(input.versionCode) || input.versionCode < 1) throw new BadRequestException({ code: 'BAD_VERSION', message: 'versionCode invalid' });
    if (await this.releases.findOne({ where: { app: input.app, versionCode: input.versionCode } })) {
      throw new ConflictException({ code: 'VERSION_EXISTS', message: 'Această versiune există deja' });
    }
    const dir = join(process.env.RELEASES_DIR ?? './storage/releases', input.app.toLowerCase());
    mkdirSync(dir, { recursive: true });
    const stored = `${input.app.toLowerCase()}-${input.versionCode}${ext}`;
    const path = join(dir, stored);
    writeFileSync(path, input.buffer);
    const rel = await this.releases.save(this.releases.create({
      app: input.app, versionCode: input.versionCode, versionName: input.versionName, releaseNotes: input.releaseNotes,
      minSupportedVersionCode: input.minSupportedVersionCode, rolloutPercent: Math.min(100, Math.max(0, input.rolloutPercent)),
      fileName: input.fileName, storagePath: path, sha256: createHash('sha256').update(input.buffer).digest('hex'),
      sizeBytes: String(input.buffer.length), createdBy: adminId,
    }));
    this.notifyUpdate(input.app);
    return rel;
  }

  async update(id: string, patch: Partial<Pick<AppRelease, 'rolloutPercent' | 'minSupportedVersionCode' | 'isActive' | 'releaseNotes'>>) {
    const r = await this.releases.findOne({ where: { id } });
    if (!r) throw notFound('Versiunea');
    if (patch.rolloutPercent != null) r.rolloutPercent = Math.min(100, Math.max(0, patch.rolloutPercent));
    if (patch.minSupportedVersionCode != null) r.minSupportedVersionCode = patch.minSupportedVersionCode;
    if (patch.isActive != null) r.isActive = patch.isActive;
    if (patch.releaseNotes != null) r.releaseNotes = patch.releaseNotes;
    await this.releases.save(r);
    this.notifyUpdate(r.app);
    return r;
  }

  /** „Forțează”: minimul devine versiunea aceasta, deci toți cei sub ea sunt blocați până actualizează. */
  async force(id: string) {
    const r = await this.releases.findOne({ where: { id } });
    if (!r) throw notFound('Versiunea');
    return this.update(id, { minSupportedVersionCode: r.versionCode, rolloutPercent: 100, isActive: true });
  }

  listReleases(app?: AppKind) { return this.releases.find({ where: app ? { app } : {}, order: { app: 'ASC', versionCode: 'DESC' } }); }

  async fileOf(id: string) {
    const r = await this.releases.findOne({ where: { id, isActive: true } });
    if (!r) throw notFound('Fișierul');
    return { release: r, stream: createReadStream(r.storagePath) };
  }

  private notifyUpdate(app: AppKind) {
    this.rt.emit(rooms.app(app), 'app.update_available', { app });
  }

  async getConfig(app: AppKind): Promise<Record<string, unknown>> {
    const rows = await this.configs.find({ where: { app } });
    const out: Record<string, unknown> = { ...DEFAULT_CONFIG[app] };
    for (const r of rows) out[r.key] = r.value;
    return out;
  }

  async setConfig(app: AppKind, values: Record<string, unknown>, adminId: string) {
    for (const [key, value] of Object.entries(values)) await this.configs.save({ app, key, value, updatedBy: adminId });
    const full = await this.getConfig(app);
    this.rt.emit(rooms.app(app), 'app.config_changed', { app, config: full });
    return full;
  }

  /** Comandă către o aplicație întreagă sau către un singur dispozitiv. */
  command(app: AppKind, type: AppCommandType, deviceId?: string, payload?: unknown) {
    this.rt.emit(deviceId ? rooms.device(deviceId) : rooms.app(app), 'app.command', { app, command: type, payload: payload ?? null });
    return { ok: true };
  }

  async deviceList(app?: AppKind) {
    return this.devices.find({ where: app ? { app } : {}, order: { lastSeenAt: 'DESC' }, take: 500 });
  }

  /** Distribuția pe versiuni pentru fiecare aplicație (câte dispozitive rulează ce). */
  async distribution() {
    return this.devices.createQueryBuilder('d').select('d.app', 'app').addSelect('d.version_code', 'versionCode').addSelect('COUNT(*)::int', 'devices').groupBy('d.app').addGroupBy('d.version_code').orderBy('d.app').addOrderBy('d.version_code', 'DESC').getRawMany();
  }

  async registerDevice(d: { deviceId: string; app: AppKind; userId: string | null; versionCode: number; versionName: string; model: string; osVersion: string }) {
    await this.devices.upsert({ ...d, online: true, lastSeenAt: new Date() }, ['deviceId']);
  }
}
