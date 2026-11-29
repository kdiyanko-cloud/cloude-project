import { Hono } from 'hono';
import { z } from 'zod';
import { APP_KINDS, type AppKind } from '../enums';
import { first } from '../db';
import { err, notFound, parse } from '../http';
import * as upd from '../updates';
import { type AppEnv, body, requireAuth, withCtx } from './middleware';

export const apps = new Hono<AppEnv>();
apps.use('*', withCtx);

const appOf = (s: string): AppKind => {
  const a = s.toUpperCase();
  if (!(APP_KINDS as readonly string[]).includes(a)) throw err(400, 'BAD_APP', 'Aplicație necunoscută');
  return a as AppKind;
};
const origin = (url: string) => new URL(url).origin;

/** Public: aplicația verifică actualizarea chiar înainte de login (ecran de blocare dacă e obligatorie). */
apps.get('/:app/update', async (c) => {
  return c.json(await upd.checkUpdate(c.env.DB, appOf(c.req.param('app')), Number(c.req.query('versionCode')) || 0, c.req.query('deviceId') ?? '', origin(c.req.url)));
});

apps.get('/:app/config', async (c) => c.json(await upd.getConfig(c.env.DB, appOf(c.req.param('app')))));

/** Fișierul se descarcă fără token (APK-ul e semnat și are SHA-256; tokenul poate expira în timpul descărcării). */
apps.get('/releases/:id/download', async (c) => {
  const r = await first(c.env.DB, 'SELECT * FROM app_releases WHERE id=? AND is_active=1', c.req.param('id'));
  if (!r) throw notFound('Fișierul');
  if (r.external_url) return c.redirect(r.external_url, 302);
  if (!c.env.RELEASES || !r.storage_key) throw err(501, 'R2_NOT_ENABLED', 'Stocarea fișierelor nu este activată.');
  const obj = await c.env.RELEASES.get(r.storage_key);
  if (!obj) throw notFound('Fișierul');
  return new Response(obj.body, {
    headers: {
      'Content-Type': r.app === 'ADMIN' ? 'application/vnd.microsoft.portable-executable' : 'application/vnd.android.package-archive',
      'Content-Length': String(obj.size),
      'Content-Disposition': `attachment; filename="${String(r.file_name).replace(/[^\w.\- ]/g, '_')}"`,
      'Cache-Control': 'public, max-age=3600',
    },
  });
});

apps.post('/devices', requireAuth(), async (c) => {
  const b = parse(z.object({ deviceId: z.string(), versionCode: z.number().int(), versionName: z.string(), model: z.string().optional(), osVersion: z.string().optional() }), await body(c));
  const u = c.get('user');
  const app = appOf(c.req.header('x-app') ?? u.role);
  await upd.registerDevice(c.env.DB, { deviceId: b.deviceId, app, userId: u.id, versionCode: b.versionCode, versionName: b.versionName, model: b.model ?? '', osVersion: b.osVersion ?? '' });
  return c.json({ ok: true }, 201);
});
