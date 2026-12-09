import { invoke } from "@tauri-apps/api/core";
import type { Db, ExecResult, SqlValue } from "../core/db/types";

/**
 * Db over the Rust rusqlite bridge. The Rust side owns a single connection,
 * so a transaction here must keep every other call out until it finishes:
 * a small async mutex serializes top-level calls and whole transactions.
 */
class Mutex {
  private tail: Promise<void> = Promise.resolve();
  async run<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((r) => (release = r));
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

function rethrow(e: unknown): never {
  if (e && typeof e === "object" && "message" in e) throw new Error(String((e as { message: unknown }).message));
  throw new Error(String(e));
}

const raw = {
  select: <T>(sql: string, params: SqlValue[] = []) => invoke<T[]>("db_select", { sql, params }).catch(rethrow),
  execute: (sql: string, params: SqlValue[] = []) => invoke<ExecResult>("db_execute", { sql, params }).catch(rethrow),
  executeBatch: (sql: string) => invoke<void>("db_execute_batch", { sql }).catch(rethrow),
};

export async function openTauriDb(): Promise<{ db: Db; path: string }> {
  const path = await invoke<string>("db_reset");
  const lock = new Mutex();

  const tx: Db = {
    select: raw.select,
    execute: raw.execute,
    executeBatch: raw.executeBatch,
    transaction: (fn) => fn(tx),
  };

  const db: Db = {
    select: (sql, params) => lock.run(() => raw.select(sql, params)),
    execute: (sql, params) => lock.run(() => raw.execute(sql, params)),
    executeBatch: (sql) => lock.run(() => raw.executeBatch(sql)),
    transaction: (fn) =>
      lock.run(async () => {
        await invoke("db_begin").catch(rethrow);
        try {
          const out = await fn(tx);
          await invoke("db_commit").catch(rethrow);
          return out;
        } catch (e) {
          await invoke("db_rollback").catch(() => {});
          throw e;
        }
      }),
  };
  return { db, path };
}

export async function backupNow(dir: string | null, keepDays = 30): Promise<string> {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return invoke<string>("db_backup", { dir, stamp, keepDays }).catch(rethrow);
}

export const isTauri = (): boolean => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
