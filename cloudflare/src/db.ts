/** Mici ajutoare peste D1. `undefined` nu poate fi legat în D1, așa că îl transformăm în null. */
type P = string | number | boolean | null | undefined;
const norm = (p: P[]) => p.map((x) => (x === undefined ? null : typeof x === 'boolean' ? (x ? 1 : 0) : x));

export const stmt = (db: D1Database, sql: string, ...p: P[]) => db.prepare(sql).bind(...norm(p));

export async function all<T = Record<string, any>>(db: D1Database, sql: string, ...p: P[]): Promise<T[]> {
  return (await stmt(db, sql, ...p).all<T>()).results;
}
export async function first<T = Record<string, any>>(db: D1Database, sql: string, ...p: P[]): Promise<T | null> {
  return (await stmt(db, sql, ...p).first<T>()) ?? null;
}
export async function run(db: D1Database, sql: string, ...p: P[]): Promise<number> {
  const r = await stmt(db, sql, ...p).run();
  return r.meta.changes ?? 0;
}
/** `?,?,?` pentru clauze IN. */
export const marks = (n: number) => Array(n).fill('?').join(',');
