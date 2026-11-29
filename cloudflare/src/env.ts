import type { Hub } from './hub';

export interface Env {
  DB: D1Database;
  HUB: DurableObjectNamespace<Hub>;
  /** Opțional: bucket R2 pentru APK/EXE din secțiunea Actualizări. */
  RELEASES?: R2Bucket;
  JWT_SECRET: string;
  /** Secret pentru crearea primului cont de administrator (pagina /setup). */
  SETUP_TOKEN?: string;
  PBKDF2_ITERATIONS?: string;
  JWT_ACCESS_TTL?: string;
  JWT_REFRESH_TTL_DAYS?: string;
}
