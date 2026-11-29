import { createMiddleware } from 'hono/factory';
import { verifyJwt, userFromClaims } from '../auth';
import type { AuthUser, Role } from '../enums';
import type { Env } from '../env';
import { nestErr } from '../http';
import { type Ctx, makeCtx } from '../hubapi';

export type AppEnv = { Bindings: Env; Variables: { user: AuthUser; ctx: Ctx } };

/** Pune în cerere contextul cu baza de date și hub-ul. */
export const withCtx = createMiddleware<AppEnv>(async (c, next) => { c.set('ctx', makeCtx(c.env)); await next(); });

/** Verifică JWT-ul de acces și (opțional) rolul cerut. */
export const requireAuth = (...roles: Role[]) => createMiddleware<AppEnv>(async (c, next) => {
  const h = c.req.header('authorization');
  if (!h?.startsWith('Bearer ')) throw nestErr(401, 'TOKEN_MISSING');
  const claims = await verifyJwt(h.slice(7), c.env.JWT_SECRET);
  if (!claims || claims.typ !== 'access') throw nestErr(401, 'TOKEN_INVALID');
  const user = userFromClaims(claims);
  c.set('user', user);
  if (roles.length && !roles.includes(user.role)) throw nestErr(403, 'ROLE_NOT_ALLOWED');
  await next();
});

/** Corpul JSON; dacă lipsește sau e invalid, obiect gol (validarea întoarce apoi 400). */
export const body = async (c: { req: { json(): Promise<any> } }): Promise<any> => { try { return await c.req.json(); } catch { return {}; } };
