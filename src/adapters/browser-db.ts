import type { Db, ExecResult, SqlValue } from "../core/db/types";

/**
 * Demo / development backend for running the UI in a plain browser
 * (`npm run dev` without Tauri). SQLite compiled to WebAssembly, saved to
 * IndexedDB after every write. Not used in the desktop app.
 */
const DB_NAME = "pos-core-demo";
const KEY = "db";

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("files");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function load(): Promise<Uint8Array | null> {
  const d = await idb();
  return new Promise((resolve, reject) => {
    const r = d.transaction("files").objectStore("files").get(KEY);
    r.onsuccess = () => resolve((r.result as Uint8Array | undefined) ?? null);
    r.onerror = () => reject(r.error);
  });
}

async function save(bytes: Uint8Array): Promise<void> {
  const d = await idb();
  await new Promise<void>((resolve, reject) => {
    const t = d.transaction("files", "readwrite");
    t.objectStore("files").put(bytes, KEY);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

export async function resetBrowserDb(): Promise<void> {
  const d = await idb();
  await new Promise<void>((resolve) => {
    const t = d.transaction("files", "readwrite");
    t.objectStore("files").delete(KEY);
    t.oncomplete = () => resolve();
  });
}

export async function openBrowserDb(): Promise<Db> {
  const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([
    import("sql.js"),
    import("sql.js/dist/sql-wasm.wasm?url"),
  ]);
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const existing = await load();
  const raw = existing ? new SQL.Database(existing) : new SQL.Database();
  raw.exec("PRAGMA foreign_keys = ON;");

  let depth = 0;
  let dirty = false;
  let chain: Promise<unknown> = Promise.resolve();
  const persist = async () => {
    if (!dirty || depth > 0) return;
    dirty = false;
    await save(raw.export());
    raw.exec("PRAGMA foreign_keys = ON;"); // export() resets pragmas
  };

  const selectNow = <T>(sql: string, params: SqlValue[] = []): T[] => {
    const stmt = raw.prepare(sql);
    try {
      stmt.bind(params);
      const out: T[] = [];
      while (stmt.step()) out.push(stmt.getAsObject() as T);
      return out;
    } finally {
      stmt.free();
    }
  };
  const executeNow = (sql: string, params: SqlValue[] = []): ExecResult => {
    raw.run(sql, params);
    dirty = true;
    return { changes: raw.getRowsModified() };
  };

  const tx: Db = {
    select: async (s, p) => selectNow(s, p),
    execute: async (s, p) => executeNow(s, p),
    executeBatch: async (s) => { raw.exec(s); dirty = true; },
    transaction: (fn) => fn(tx),
  };

  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => {});
    return next;
  };

  return {
    select: (s, p) => serial(async () => selectNow(s, p)),
    execute: (s, p) => serial(async () => { const r = executeNow(s, p); await persist(); return r; }),
    executeBatch: (s) => serial(async () => { raw.exec(s); dirty = true; await persist(); }),
    transaction: (fn) =>
      serial(async () => {
        depth++;
        raw.exec("BEGIN IMMEDIATE");
        try {
          const out = await fn(tx);
          raw.exec("COMMIT");
          depth--;
          await persist();
          return out;
        } catch (e) {
          raw.exec("ROLLBACK");
          depth--;
          dirty = false;
          throw e;
        }
      }),
  };
}
