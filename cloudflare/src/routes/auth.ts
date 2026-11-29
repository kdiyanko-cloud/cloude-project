import { Hono } from 'hono';
import { z } from 'zod';
import { burnVerify, hashPassword, safeEqualStr, sha256Hex, signJwt, verifyJwt, verifyPassword } from '../auth';
import { ROLES, type Role } from '../enums';
import type { Env } from '../env';
import { run, first } from '../db';
import { err, now, parse, uuid } from '../http';
import type { UserRow } from '../rows';
import { type AppEnv, body, requireAuth, withCtx } from './middleware';

const Login = z.object({ phone: z.string(), password: z.string(), role: z.enum(ROLES).optional() });
const Register = z.object({
  role: z.enum(ROLES), name: z.string().min(2), phone: z.string(), password: z.string().min(8),
  email: z.string().optional(), vehicle: z.string().optional(),
});
const Refresh = z.object({ refreshToken: z.string() });

export const profile = (u: UserRow) => ({ id: u.id, role: u.role, name: u.name, phone: u.phone, restaurantId: u.restaurant_id, approvalStatus: u.approval_status });

async function issue(env: Env, u: UserRow) {
  const base = { sub: u.id, role: u.role as Role, rid: u.restaurant_id };
  const accessTtl = Number(env.JWT_ACCESS_TTL ?? 900);
  const days = Number(env.JWT_REFRESH_TTL_DAYS ?? 30);
  const accessToken = await signJwt({ ...base, typ: 'access' }, env.JWT_SECRET, accessTtl);
  const jti = uuid().slice(0, 16);
  const refreshToken = await signJwt({ ...base, typ: 'refresh', jti }, env.JWT_SECRET, days * 86400);
  await run(env.DB, 'UPDATE users SET refresh_token_hash=? WHERE id=?', await sha256Hex(refreshToken), u.id);
  return { accessToken, refreshToken, expiresIn: accessTtl, user: profile(u) };
}

export const auth = new Hono<AppEnv>();
auth.use('*', withCtx);

auth.post('/register', async (c) => {
  const b = parse(Register, await body(c));
  if (b.role === 'ADMIN' || b.role === 'RESTAURANT') throw err(403, 'ROLE_NOT_SELF_SERVICE', 'Conturile de admin și restaurant se creează din Admin');
  if (await first(c.env.DB, 'SELECT id FROM users WHERE phone=?', b.phone)) throw err(409, 'PHONE_TAKEN', 'Telefon deja folosit');
  const id = uuid();
  try {
    await run(c.env.DB,
      `INSERT INTO users (id, role, name, phone, email, password_hash, approval_status, vehicle, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
      id, b.role, b.name, b.phone, b.email ?? null, await hashPassword(b.password, c.env), b.role === 'CUSTOMER' ? 'APPROVED' : 'PENDING', b.vehicle ?? null, now());
  } catch (e) {
    if (/UNIQUE/i.test(String(e))) throw err(409, 'PHONE_TAKEN', 'Telefon sau email deja folosit');
    throw e;
  }
  return c.json(profile((await first<UserRow>(c.env.DB, 'SELECT * FROM users WHERE id=?', id))!), 201);
});

auth.post('/login', async (c) => {
  const b = parse(Login, await body(c));
  const u = await first<UserRow>(c.env.DB, 'SELECT * FROM users WHERE phone=?', b.phone);
  if (!u) await burnVerify(b.password, c.env);
  const v = u ? await verifyPassword(b.password, u.password_hash, c.env) : { ok: false, needsRehash: false };
  if (!u || !v.ok) throw err(401, 'BAD_CREDENTIALS', 'Telefon sau parolă greșită');
  if (b.role && u.role !== b.role) throw err(403, 'WRONG_APP', 'Contul nu aparține acestei aplicații');
  if (u.approval_status !== 'APPROVED') throw err(403, 'NOT_APPROVED', 'Contul așteaptă aprobarea administratorului');
  if (v.needsRehash) await run(c.env.DB, 'UPDATE users SET password_hash=? WHERE id=?', await hashPassword(b.password, c.env), u.id);
  return c.json(await issue(c.env, u), 201);
});

auth.post('/refresh', async (c) => {
  const b = parse(Refresh, await body(c));
  const bad = () => err(401, 'REFRESH_INVALID', 'Sesiune invalidă');
  const claims = await verifyJwt(b.refreshToken, c.env.JWT_SECRET);
  if (!claims || claims.typ !== 'refresh') throw bad();
  const u = await first<UserRow>(c.env.DB, 'SELECT * FROM users WHERE id=?', claims.sub);
  if (!u || !u.refresh_token_hash || !safeEqualStr(u.refresh_token_hash, await sha256Hex(b.refreshToken)) || u.approval_status !== 'APPROVED') {
    throw err(401, 'REFRESH_REVOKED', 'Sesiune încheiată');
  }
  return c.json(await issue(c.env, u), 201); // rotește: tokenul vechi nu mai merge
});

/** Verificare rapidă a sesiunii; clienții o folosesc și ca să-și reîmprospăteze tokenul. */
auth.get('/me', requireAuth(), (c) => c.json(c.get('user')));

auth.post('/logout', requireAuth(), async (c) => {
  await run(c.env.DB, 'UPDATE users SET refresh_token_hash=NULL WHERE id=?', c.get('user').id);
  return c.json({ ok: true }, 201);
});

