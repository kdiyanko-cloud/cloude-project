import type { AppCommandType, AppKind } from './enums';
import { rooms } from './enums';
import { all, first, run } from './db';
import { err, notFound, now, uuid } from './http';
import type { Ctx } from './hubapi';
import { releaseDto } from './rows';

export interface UpdateInfo {
  available: boolean; mandatory: boolean; versionCode: number; versionName: string; releaseNotes: string;
  downloadUrl: string | null; sha256: string | null; sizeBytes: number; minSupportedVersionCode: number;
}

const DEFAULT_CONFIG: Record<AppKind, Record<string, unknown>> = {
  CUSTOMER: { maintenance: false, maintenanceMessage: '' },
  COURIER: { maintenance: false, maintenanceMessage: '', gpsIntervalMovingSec: 5, gpsIntervalIdleSec: 15, offerSeconds: 30 },
  RESTAURANT: { maintenance: false, maintenanceMessage: '', alertRepeatSec: 8, alertVolume: 1.0, prepOptionsMin: [10, 15, 20, 30] },
  ADMIN: { maintenance: false, maintenanceMessage: '' },
};

/** Procentul de lansare e stabil per dispozitiv: același deviceId cade mereu în aceeași găleată 0–99. */
export async function rolloutBucket(deviceId: string): Promise<number> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(deviceId)));
  return ((h[0] << 8) | h[1]) % 100;
}

const fileUrl = (base: string, r: Record<string, any>) => r.external_url ?? `${base}/api/v1/apps/releases/${r.id}/download`;

/** Ce versiune ar trebui să primească acest dispozitiv. */
export async function checkUpdate(db: D1Database, app: AppKind, currentVersionCode: number, deviceId: string, baseUrl: string): Promise<UpdateInfo> {
  const active = await all(db, 'SELECT * FROM app_releases WHERE app=? AND is_active=1 ORDER BY version_code DESC', app);
  const bucket = await rolloutBucket(deviceId || 'anon');
  const eligible = active.find((r) => r.rollout_percent > bucket);
  // minimul obligatoriu e cel mai mare minSupported dintre versiunile active (indiferent de lansarea treptată)
  const minSupported = active.reduce((m, r) => Math.max(m, r.min_supported_version_code), 0);
  const none: UpdateInfo = { available: false, mandatory: currentVersionCode < minSupported, versionCode: currentVersionCode, versionName: '', releaseNotes: '', downloadUrl: null, sha256: null, sizeBytes: 0, minSupportedVersionCode: minSupported };
  if (!eligible || eligible.version_code <= currentVersionCode) return none;
  return {
    available: true, mandatory: currentVersionCode < minSupported, versionCode: eligible.version_code, versionName: eligible.version_name,
    releaseNotes: eligible.release_notes, downloadUrl: fileUrl(baseUrl, eligible), sha256: eligible.sha256, sizeBytes: eligible.size_bytes,
    minSupportedVersionCode: minSupported,
  };
}

export interface PublishMeta {
  app: AppKind; versionCode: number; versionName: string; releaseNotes: string; minSupportedVersionCode: number; rolloutPercent: number; fileName: string;
}

async function assertNewVersion(db: D1Database, app: AppKind, versionCode: number) {
  if (!Number.isInteger(versionCode) || versionCode < 1) throw err(400, 'BAD_VERSION', 'versionCode invalid');
  if (await first(db, 'SELECT id FROM app_releases WHERE app=? AND version_code=?', app, versionCode)) throw err(409, 'VERSION_EXISTS', 'Această versiune există deja');
}
const ext = (app: AppKind) => (app === 'ADMIN' ? '.exe' : '.apk');
const clampPct = (n: number) => Math.min(100, Math.max(0, Number.isFinite(n) ? n : 100));

/** Fișierul vine ca flux direct în R2 (fără să trecem prin memoria sau procesorul Worker-ului); R2 verifică SHA-256-ul primit de la client. */
export async function publishUpload(ctx: Ctx, m: PublishMeta, sha256: string, body: ReadableStream | null, adminId: string) {
  const { db, env } = ctx;
  if (!env.RELEASES) throw err(501, 'R2_NOT_ENABLED', 'Pentru încărcarea fișierelor trebuie activat R2 în contul Cloudflare (vezi cloudflare/README.md). Alternativ, publică un link extern.');
  if (!m.fileName.toLowerCase().endsWith(ext(m.app))) throw err(400, 'BAD_FILE', `Fișierul trebuie să fie ${ext(m.app)}`);
  if (!/^[0-9a-f]{64}$/i.test(sha256)) throw err(400, 'BAD_SHA256', 'Lipsește suma SHA-256 (antetul X-Sha256).');
  if (!body) throw err(400, 'NO_FILE', 'Lipsește fișierul');
  await assertNewVersion(db, m.app, m.versionCode);
  const key = `${m.app.toLowerCase()}/${m.app.toLowerCase()}-${m.versionCode}${ext(m.app)}`;
  let obj: R2Object;
  try {
    obj = await env.RELEASES.put(key, body, { sha256: sha256.toLowerCase(), httpMetadata: { contentType: m.app === 'ADMIN' ? 'application/vnd.microsoft.portable-executable' : 'application/vnd.android.package-archive' } });
  } catch (e) {
    if (/checksum|sha-?256|digest/i.test(String(e))) throw err(400, 'BAD_CHECKSUM', 'Suma SHA-256 nu se potrivește cu fișierul primit. Încearcă din nou.');
    throw e;
  }
  const id = uuid();
  await run(db,
    `INSERT INTO app_releases (id, app, version_code, version_name, file_name, storage_key, sha256, size_bytes, release_notes, min_supported_version_code, rollout_percent, created_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, m.app, m.versionCode, m.versionName, m.fileName, key, sha256.toLowerCase(), obj.size, m.releaseNotes, m.minSupportedVersionCode, clampPct(m.rolloutPercent), adminId, now());
  await notifyUpdate(ctx, m.app);
  return releaseDto((await first(db, 'SELECT * FROM app_releases WHERE id=?', id))!);
}

/** Publică o versiune al cărei fișier stă în alt loc (de exemplu GitHub Releases). Nu cere R2. */
export async function publishExternal(ctx: Ctx, m: PublishMeta & { downloadUrl: string; sha256: string; sizeBytes: number }, adminId: string) {
  const { db } = ctx;
  if (!/^https:\/\//i.test(m.downloadUrl)) throw err(400, 'BAD_URL', 'Adresa de descărcare trebuie să înceapă cu https://');
  if (!/^[0-9a-f]{64}$/i.test(m.sha256)) throw err(400, 'BAD_SHA256', 'SHA-256 invalid');
  await assertNewVersion(db, m.app, m.versionCode);
  const id = uuid();
  await run(db,
    `INSERT INTO app_releases (id, app, version_code, version_name, file_name, external_url, sha256, size_bytes, release_notes, min_supported_version_code, rollout_percent, created_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, m.app, m.versionCode, m.versionName, m.fileName, m.downloadUrl, m.sha256.toLowerCase(), m.sizeBytes, m.releaseNotes, m.minSupportedVersionCode, clampPct(m.rolloutPercent), adminId, now());
  await notifyUpdate(ctx, m.app);
  return releaseDto((await first(db, 'SELECT * FROM app_releases WHERE id=?', id))!);
}

export async function updateRelease(ctx: Ctx, id: string, patch: { rolloutPercent?: number; minSupportedVersionCode?: number; isActive?: boolean; releaseNotes?: string }) {
  const { db } = ctx;
  const r = await first(db, 'SELECT * FROM app_releases WHERE id=?', id);
  if (!r) throw notFound('Versiunea');
  const rollout = patch.rolloutPercent != null ? clampPct(patch.rolloutPercent) : r.rollout_percent;
  const min = patch.minSupportedVersionCode ?? r.min_supported_version_code;
  const active = patch.isActive != null ? (patch.isActive ? 1 : 0) : r.is_active;
  const notes = patch.releaseNotes ?? r.release_notes;
  await run(db, 'UPDATE app_releases SET rollout_percent=?, min_supported_version_code=?, is_active=?, release_notes=? WHERE id=?', rollout, min, active, notes, id);
  await notifyUpdate(ctx, r.app);
  return releaseDto((await first(db, 'SELECT * FROM app_releases WHERE id=?', id))!);
}

/** „Forțează”: minimul devine versiunea aceasta, deci toți cei sub ea sunt blocați până actualizează. */
export async function forceRelease(ctx: Ctx, id: string) {
  const r = await first(ctx.db, 'SELECT * FROM app_releases WHERE id=?', id);
  if (!r) throw notFound('Versiunea');
  return updateRelease(ctx, id, { minSupportedVersionCode: r.version_code, rolloutPercent: 100, isActive: true });
}

export async function listReleases(db: D1Database, app?: AppKind) {
  const rows = app ? await all(db, 'SELECT * FROM app_releases WHERE app=? ORDER BY version_code DESC', app) : await all(db, 'SELECT * FROM app_releases ORDER BY app ASC, version_code DESC');
  return rows.map(releaseDto);
}

export async function notifyUpdate(ctx: Ctx, app: AppKind) {
  await ctx.hub.emit(rooms.app(app), 'app.update_available', { app });
}

export async function getConfig(db: D1Database, app: AppKind): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = { ...DEFAULT_CONFIG[app] };
  for (const r of await all(db, 'SELECT key, value FROM remote_config WHERE app=?', app)) {
    try { out[r.key] = JSON.parse(r.value); } catch { out[r.key] = r.value; }
  }
  return out;
}

export async function setConfig(ctx: Ctx, app: AppKind, values: Record<string, unknown>, adminId: string) {
  const ts = now();
  const stmts = Object.entries(values).map(([k, v]) => ctx.db.prepare(
    `INSERT INTO remote_config (app, key, value, updated_by, updated_at) VALUES (?,?,?,?,?)
     ON CONFLICT(app, key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
  ).bind(app, k, JSON.stringify(v ?? null), adminId, ts));
  if (stmts.length) await ctx.db.batch(stmts);
  const full = await getConfig(ctx.db, app);
  await ctx.hub.emit(rooms.app(app), 'app.config_changed', { app, config: full });
  return full;
}

/** Comandă către o aplicație întreagă sau către un singur dispozitiv. */
export async function command(ctx: Ctx, app: AppKind, type: AppCommandType, deviceId?: string, payload?: unknown) {
  await ctx.hub.emit(deviceId ? rooms.device(deviceId) : rooms.app(app), 'app.command', { app, command: type, payload: payload ?? null });
  return { ok: true };
}

export async function deviceList(db: D1Database, app?: AppKind) {
  const { deviceDto } = await import('./rows');
  const rows = app ? await all(db, 'SELECT * FROM device_sessions WHERE app=? ORDER BY last_seen_at DESC LIMIT 500', app) : await all(db, 'SELECT * FROM device_sessions ORDER BY last_seen_at DESC LIMIT 500');
  return rows.map(deviceDto);
}

/** Distribuția pe versiuni pentru fiecare aplicație (câte dispozitive rulează ce). */
export async function distribution(db: D1Database) {
  return all(db, 'SELECT app, version_code AS "versionCode", COUNT(*) AS devices FROM device_sessions GROUP BY app, version_code ORDER BY app, version_code DESC');
}

export async function registerDevice(db: D1Database, d: { deviceId: string; app: AppKind; userId: string | null; versionCode: number; versionName: string; model: string; osVersion: string }) {
  await run(db,
    `INSERT INTO device_sessions (device_id, app, user_id, version_code, version_name, model, os_version, online, last_seen_at) VALUES (?,?,?,?,?,?,?,1,?)
     ON CONFLICT(device_id) DO UPDATE SET app=excluded.app, user_id=excluded.user_id, version_code=excluded.version_code, version_name=excluded.version_name,
       model=excluded.model, os_version=excluded.os_version, online=1, last_seen_at=excluded.last_seen_at`,
    d.deviceId, d.app, d.userId, d.versionCode, d.versionName, d.model, d.osVersion, now());
}

