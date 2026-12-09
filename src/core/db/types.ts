/**
 * The storage contract the whole core is written against.
 *
 * In the desktop app this is backed by a single rusqlite connection on the
 * Rust side (see src-tauri/src/db.rs and src/adapters/tauri-db.ts). In tests it
 * is backed by node:sqlite. Both run the same SQL, so tests exercise the real
 * schema, triggers and constraints.
 */
export type SqlValue = string | number | null;

export interface ExecResult {
  changes: number;
}

export interface Db {
  select<T = Record<string, unknown>>(sql: string, params?: SqlValue[]): Promise<T[]>;
  execute(sql: string, params?: SqlValue[]): Promise<ExecResult>;
  /** Runs several statements separated by semicolons, no params (migrations). */
  executeBatch(sql: string): Promise<void>;
  /**
   * Runs fn inside BEGIN IMMEDIATE ... COMMIT. Any throw rolls back.
   * Nested calls reuse the outer transaction.
   */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
}

export async function one<T>(db: Db, sql: string, params?: SqlValue[]): Promise<T | undefined> {
  const rows = await db.select<T>(sql, params);
  return rows[0];
}

export async function scalar<T = number>(db: Db, sql: string, params?: SqlValue[]): Promise<T> {
  const row = await one<Record<string, T>>(db, sql, params);
  if (!row) throw new Error("scalar query returned no row");
  return Object.values(row)[0] as T;
}
