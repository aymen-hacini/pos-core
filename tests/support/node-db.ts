import { DatabaseSync } from "node:sqlite";
import type { Db, ExecResult, SqlValue } from "../../src/core/db/types";

/**
 * Test adapter over node:sqlite with the same pragmas the desktop app uses.
 * Transactions are serialized the same way as the Tauri adapter.
 */
export function openNodeDb(path = ":memory:"): Db & { close(): void } {
  const raw = new DatabaseSync(path);
  raw.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
  let depth = 0;

  const db: Db & { close(): void } = {
    async select<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
      return raw.prepare(sql).all(...params) as T[];
    },
    async execute(sql: string, params: SqlValue[] = []): Promise<ExecResult> {
      const r = raw.prepare(sql).run(...params);
      return { changes: Number(r.changes) };
    },
    async executeBatch(sql: string): Promise<void> {
      raw.exec(sql);
    },
    async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
      if (depth > 0) return fn(db);
      depth++;
      raw.exec("BEGIN IMMEDIATE");
      try {
        const out = await fn(db);
        raw.exec("COMMIT");
        return out;
      } catch (e) {
        raw.exec("ROLLBACK");
        throw e;
      } finally {
        depth--;
      }
    },
    close: () => raw.close(),
  };
  return db;
}
