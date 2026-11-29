import type { ZodTypeAny, z } from 'zod';

/** Eroare HTTP cu corp JSON, în aceeași formă ca la varianta NestJS ({code,message} sau {statusCode,message,error}). */
export class HttpError extends Error {
  constructor(public status: number, public body: unknown) { super(JSON.stringify(body)); }
}

const REASON: Record<number, string> = { 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict', 501: 'Not Implemented' };

/** Eroare cu cod stabil pentru aplicații. */
export const err = (status: number, code: string, message: string) => new HttpError(status, { code, message });
/** Eroare scurtă în stilul NestJS: `UnauthorizedException('TOKEN_MISSING')`. */
export const nestErr = (status: number, message: string) => new HttpError(status, { statusCode: status, message, error: REASON[status] ?? 'Error' });
export const notFound = (what: string) => err(404, 'NOT_FOUND', `${what} nu există`);

/** Validează `data` cu o schemă zod; la eșec întoarce 400 cu lista de mesaje, ca ValidationPipe din Nest. */
export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    const message = r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`);
    throw new HttpError(400, { statusCode: 400, message, error: 'Bad Request' });
  }
  return r.data;
}

export const toBool = (v: unknown): boolean => v === 1 || v === true;
export const now = (): string => new Date().toISOString();
export const uuid = (): string => crypto.randomUUID();
