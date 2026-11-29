import type { AuthUser, Role } from './enums';
import type { Env } from './env';

const enc = new TextEncoder();
const dec = new TextDecoder();

/* ---------- base64url ---------- */
export function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
}
export const toHex = (b: ArrayBuffer | Uint8Array) => [...(b instanceof Uint8Array ? b : new Uint8Array(b))].map((x) => x.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

function safeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
export const safeEqualStr = (a: string, b: string) => safeEqual(enc.encode(a), enc.encode(b));

/* ---------- JWT (HS256) ---------- */
let keyCache: { secret: string; key: CryptoKey } | null = null;
async function hmacKey(secret: string): Promise<CryptoKey> {
  if (keyCache?.secret === secret) return keyCache.key;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  keyCache = { secret, key };
  return key;
}

export interface Claims { sub: string; role: Role; rid: string | null; typ: 'access' | 'refresh'; jti?: string; iat: number; exp: number }

export async function signJwt(claims: Omit<Claims, 'iat' | 'exp'>, secret: string, ttlSec: number): Promise<string> {
  const iat = Math.floor(Date.now() / 1000);
  const head = b64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = b64url(enc.encode(JSON.stringify({ ...claims, iat, exp: iat + ttlSec })));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}

export async function verifyJwt(token: string, secret: string): Promise<Claims | null> {
  try {
    const [h, b, s] = token.split('.');
    if (!h || !b || !s) return null;
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), unb64url(s), enc.encode(`${h}.${b}`));
    if (!ok) return null;
    const head = JSON.parse(dec.decode(unb64url(h)));
    if (head.alg !== 'HS256') return null;
    const c = JSON.parse(dec.decode(unb64url(b))) as Claims;
    if (typeof c.exp !== 'number' || c.exp < Math.floor(Date.now() / 1000)) return null;
    return c;
  } catch { return null; }
}

export const userFromClaims = (c: Claims): AuthUser => ({ id: c.sub, role: c.role, restaurantId: c.rid ?? null });

/* ---------- parole: PBKDF2-SHA256 (WebCrypto, nativ în Workers) ----------
 * Formatul păstrează numărul de iterații: `pbkdf2$<iter>$<sare>$<hash>`. Dacă îl crești mai târziu
 * (plan plătit, mai mult timp de procesor), parolele vechi merg în continuare și se re-hașează la login. */
// Planul gratuit Workers dă ~10 ms de procesor per cerere; PBKDF2 la 100.000 de iterații consumă ~16 ms, deci pornim de la 30.000 (~5 ms).
// Pe planul plătit (30 s de procesor) setează PBKDF2_ITERATIONS=100000 (maximul acceptat de Workers); parolele existente se re-hașează la următorul login.
const DEFAULT_ITER = 30_000;

export const iterations = (env: Env) => Math.min(100_000, Math.max(1_000, Number(env.PBKDF2_ITERATIONS) || DEFAULT_ITER));

async function derive(password: string, salt: Uint8Array, iter: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}

export async function hashPassword(password: string, env: Env): Promise<string> {
  const iter = iterations(env);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${iter}$${b64url(salt)}$${b64url(await derive(password, salt, iter))}`;
}

/** Cheltuie același timp ca o verificare reală, ca un telefon inexistent să nu se deosebească după durata răspunsului. */
export async function burnVerify(password: string, env: Env): Promise<void> {
  await derive(password, new Uint8Array(16), iterations(env));
}

/** `needsRehash` e true când parola e corectă, dar hash-ul are mai puține iterații decât setarea curentă. */
export async function verifyPassword(password: string, stored: string, env: Env): Promise<{ ok: boolean; needsRehash: boolean }> {
  const [alg, it, salt, hash] = stored.split('$');
  if (alg !== 'pbkdf2' || !it || !salt || !hash) return { ok: false, needsRehash: false };
  const iter = Number(it);
  const got = await derive(password, unb64url(salt), iter);
  const ok = safeEqual(got, unb64url(hash));
  return { ok, needsRehash: ok && iter < iterations(env) };
}
