import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { verifyJwt } from './auth';
import type { Env } from './env';
import { HttpError } from './http';
import { admin } from './routes/admin';
import { apps } from './routes/apps';
import { auth } from './routes/auth';
import { courier } from './routes/courier';
import { customer } from './routes/customer';
import type { AppEnv } from './routes/middleware';
import { restaurant } from './routes/restaurant';
import { SETUP_HTML, setup } from './routes/setup';

export { Hub } from './hub';

const app = new Hono<AppEnv>();
app.use('*', cors());

app.get('/', (c) => c.json({ name: 'Yoyo Food API', status: 'ok', rest: '/api/v1', websocket: '/ws', setup: '/setup' }));
app.get('/health', (c) => c.json({ ok: true, time: new Date().toISOString() }));
app.get('/setup', (c) => c.html(SETUP_HTML));

app.route('/api/v1/setup', setup);
app.route('/api/v1/auth', auth);
app.route('/api/v1/customer', customer);
app.route('/api/v1/restaurant', restaurant);
app.route('/api/v1/courier', courier);
app.route('/api/v1/admin', admin);
app.route('/api/v1/apps', apps);

/**
 * WebSocket nativ, nu Socket.IO, ca să poată fi consumat simplu din OkHttp și din ClientWebSocket (.NET).
 * Tokenul se verifică aici; conexiunea validă e predată hub-ului. Un token invalid primește 101 și apoi închidere cu 4401
 * (clienții se bazează pe codul 4401 ca să-și reîmprospăteze sesiunea).
 */
/**
 * WebSocket nativ, nu Socket.IO, ca să poată fi consumat simplu din OkHttp și din ClientWebSocket (.NET).
 * Tokenul se verifică aici; conexiunea validă e predată hub-ului. Un token invalid primește 101 și apoi închidere cu 4401
 * (clienții se bazează pe codul 4401 ca să-și reîmprospăteze sesiunea).
 * Rulează înaintea lui Hono: un răspuns 101 nu trebuie copiat de middleware-uri.
 */
async function handleWs(req: Request, env: Env): Promise<Response> {
  if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected websocket', { status: 426 });
  const url = new URL(req.url);
  const claims = await verifyJwt(url.searchParams.get('token') ?? '', env.JWT_SECRET);
  if (!claims || claims.typ !== 'access') {
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    server.close(4401, 'TOKEN_INVALID');
    return new Response(null, { status: 101, webSocket: client });
  }
  const h = new Headers(req.headers);
  h.set('x-yoyo-user', claims.sub);
  h.set('x-yoyo-role', claims.role);
  h.set('x-yoyo-rid', claims.rid ?? '');
  h.set('x-yoyo-app', req.headers.get('x-app') ?? url.searchParams.get('app') ?? '');
  h.set('x-yoyo-device', req.headers.get('x-device-id') ?? url.searchParams.get('device') ?? '');
  h.set('x-yoyo-version', req.headers.get('x-app-version') ?? url.searchParams.get('v') ?? '0');
  return env.HUB.get(env.HUB.idFromName('main')).fetch(new Request(req, { headers: h }));
}

app.notFound((c) => c.json({ statusCode: 404, message: `Cannot ${c.req.method} ${new URL(c.req.url).pathname}`, error: 'Not Found' }, 404));

app.onError((e, c) => {
  if (e instanceof HttpError) return c.json(e.body as object, e.status as 400);
  console.error('eroare neprevăzută:', e);
  return c.json({ statusCode: 500, message: 'Internal server error' }, 500);
});

export default {
  fetch(req, env, ctx) {
    if (new URL(req.url).pathname === '/ws') return handleWs(req, env);
    return app.fetch(req, env, ctx);
  },
} satisfies ExportedHandler<Env>;
