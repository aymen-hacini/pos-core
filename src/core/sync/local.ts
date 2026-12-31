/**
 * The till's side of cloud sync: which tables travel, the triggers that note
 * every change in sync_outbox, reading changes out and writing the cloud's
 * changes in.
 *
 * How it stays correct offline:
 * - Every row has a random text id, so rows made on two tills never collide.
 * - Money, stock and balances are append-only ledgers (sales, stock movements,
 *   customer and supplier ledgers), so two tills adding rows never overwrite
 *   each other; totals are sums of rows.
 * - A row edited on two tills keeps the version the cloud received last.
 * - Shop-wide document numbers (repair 12, quote 7...) can be taken by two
 *   tills while offline. The document the cloud saw first keeps the number;
 *   the till that made the other one gives it the next free number and sends
 *   that out. Other tills keep a stand-in number until that arrives.
 */
import type { Db, SqlValue } from "../db/types";
import { one } from "../db/types";
import { newId } from "../util";

/** Tables that stay on this till: settings for its own printer and backup folder, its parked carts, sync bookkeeping. */
export const LOCAL_TABLES = new Set([
  "schema_migration",
  "sync_outbox",
  "sync_state",
  "sync_own",
  "sync_conflict",
  "app_setting",
  "held_cart",
]);

/** Columns that describe this till only. */
const LOCAL_COLUMNS: Record<string, string[]> = {
  device: ["is_local", "last_seen_at"],
};

/** Shop-wide numbers that two offline tills can both hand out. `scope` restarts the count (per day). */
export const NUMBERED: Record<string, { column: string; scope?: string }> = {
  repair_ticket: { column: "number" },
  quote: { column: "number" },
  preorder: { column: "number" },
  purchase: { column: "number" },
  supplier_order: { column: "number" },
  kitchen_order: { column: "number", scope: "business_date" },
  queue_ticket: { column: "number", scope: "business_date" },
};

export interface TableInfo {
  name: string;
  columns: string[];
  pk: string[];
}

export interface RowChange {
  entity: string;
  entity_id: string;
  op: "upsert" | "delete";
  payload: Record<string, SqlValue> | null;
}

const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`bad identifier ${s}`);
  return `"${s}"`;
};

export async function syncedTables(db: Db): Promise<TableInfo[]> {
  const names = await db.select<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  const out: TableInfo[] = [];
  for (const { name } of names) {
    if (LOCAL_TABLES.has(name)) continue;
    const cols = await db.select<{ name: string; pk: number }>(`PRAGMA table_info(${ident(name)})`);
    const pk = cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name);
    if (!pk.length) continue;
    out.push({ name, columns: cols.map((c) => c.name), pk });
  }
  return out;
}

/** The text id a row travels under: the key itself, or a JSON array for two-column keys. */
function keyExpr(t: TableInfo, rowRef: "NEW" | "OLD"): string {
  return t.pk.length === 1 ? `${rowRef}.${ident(t.pk[0]!)}` : `json_array(${t.pk.map((c) => `${rowRef}.${ident(c)}`).join(", ")})`;
}

export function keyOf(t: TableInfo, row: Record<string, unknown>): string {
  return t.pk.length === 1 ? String(row[t.pk[0]!]) : JSON.stringify(t.pk.map((c) => row[c]));
}

function keyValues(t: TableInfo, entityId: string): SqlValue[] {
  return t.pk.length === 1 ? [entityId] : (JSON.parse(entityId) as SqlValue[]);
}

const pkWhere = (t: TableInfo) => t.pk.map((c) => `${ident(c)} = ?`).join(" AND ");

/**
 * (Re)creates the outbox triggers on every synced table. Run after every
 * migration, so tables and columns added by updates are covered. Cheap: a few
 * statements per table.
 */
export async function installSyncTriggers(db: Db): Promise<void> {
  const tables = await syncedTables(db);
  const existing = await db.select<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'sync\\_%' ESCAPE '\\'");
  const sql: string[] = existing.map((r) => `DROP TRIGGER ${ident(r.name)};`);
  const when = "WHEN (SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)";
  const stamp = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
  for (const t of tables) {
    const n = ident(t.name);
    const entity = `'${t.name}'`;
    const outbox = (ref: "NEW" | "OLD", op: string) =>
      `INSERT INTO sync_outbox (id, entity, entity_id, op, payload_json, created_at) VALUES (lower(hex(randomblob(16))), ${entity}, ${keyExpr(t, ref)}, '${op}', '{}', ${stamp});`;
    const own = NUMBERED[t.name] ? `INSERT OR IGNORE INTO sync_own (entity, entity_id) VALUES (${entity}, ${keyExpr(t, "NEW")});` : "";
    sql.push(`CREATE TRIGGER ${ident(`sync_${t.name}_i`)} AFTER INSERT ON ${n} ${when} BEGIN ${outbox("NEW", "insert")} ${own} END;`);
    sql.push(`CREATE TRIGGER ${ident(`sync_${t.name}_u`)} AFTER UPDATE ON ${n} ${when} BEGIN ${outbox("NEW", "update")} END;`);
    sql.push(`CREATE TRIGGER ${ident(`sync_${t.name}_d`)} AFTER DELETE ON ${n} ${when} BEGIN ${outbox("OLD", "delete")} END;`);
  }
  await db.transaction((tx) => tx.executeBatch(sql.join("\n")));
}

export interface SyncState {
  enabled: number;
  cursor: number;
  last_sync_at: string | null;
  last_error: string | null;
}

export async function getSyncState(db: Db): Promise<SyncState> {
  return (await one<SyncState>(db, "SELECT enabled, cursor, last_sync_at, last_error FROM sync_state WHERE id = 1"))!;
}

/**
 * Switches change tracking on. `snapshot` queues every row already on this
 * till (a shop going to the cloud for the first time); a till that joined from
 * the cloud already has the cloud's rows and skips it.
 */
export async function enableTracking(db: Db, snapshot: boolean): Promise<void> {
  const tables = await syncedTables(db);
  await db.transaction(async (tx) => {
    await tx.execute("UPDATE sync_state SET enabled = 1 WHERE id = 1");
    if (!snapshot) return;
    for (const t of tables) {
      const key = t.pk.length === 1 ? ident(t.pk[0]!) : `json_array(${t.pk.map(ident).join(", ")})`;
      await tx.execute(
        `INSERT INTO sync_outbox (id, entity, entity_id, op, payload_json, created_at)
         SELECT lower(hex(randomblob(16))), ?, ${key}, 'insert', '{}', strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM ${ident(t.name)}`,
        [t.name],
      );
      if (NUMBERED[t.name]) {
        await tx.execute(`INSERT OR IGNORE INTO sync_own (entity, entity_id) SELECT ?, ${key} FROM ${ident(t.name)}`, [t.name]);
      }
    }
  });
}

export async function disableTracking(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute("UPDATE sync_state SET enabled = 0, cursor = 0, last_error = NULL WHERE id = 1");
    await tx.execute("DELETE FROM sync_outbox");
  });
}

export async function pendingCount(db: Db): Promise<number> {
  const r = await one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM (SELECT 1 FROM sync_outbox GROUP BY entity, entity_id)");
  return r?.n ?? 0;
}

export interface OutboxBatch {
  changes: RowChange[];
  /** Pass back to `ackOutbox` once the cloud has them. */
  marks: { entity: string; entity_id: string; upto: number }[];
}

/** The next changed rows, newest state of each, oldest change first. */
export async function readOutbox(db: Db, limit = 500): Promise<OutboxBatch> {
  const tables = new Map((await syncedTables(db)).map((t) => [t.name, t]));
  const keys = await db.select<{ entity: string; entity_id: string; upto: number }>(
    // The last change of each row, found by walking the outbox from its start: grouping
    // the whole outbox again for every batch holds up the till during a shop's first upload.
    `SELECT entity, entity_id, rowid AS upto FROM sync_outbox o
     WHERE NOT EXISTS (SELECT 1 FROM sync_outbox n WHERE n.entity = o.entity AND n.entity_id = o.entity_id AND n.rowid > o.rowid)
     ORDER BY rowid LIMIT ?`,
    [limit],
  );
  const changes: RowChange[] = [];
  for (const k of keys) {
    const t = tables.get(k.entity);
    if (!t) continue; // a table removed by an update: drop its leftovers
    const row = await one<Record<string, SqlValue>>(db, `SELECT * FROM ${ident(t.name)} WHERE ${pkWhere(t)}`, keyValues(t, k.entity_id));
    if (!row) {
      changes.push({ entity: t.name, entity_id: k.entity_id, op: "delete", payload: null });
      continue;
    }
    for (const c of LOCAL_COLUMNS[t.name] ?? []) delete row[c];
    changes.push({ entity: t.name, entity_id: k.entity_id, op: "upsert", payload: row });
  }
  return { changes, marks: keys };
}

export async function ackOutbox(db: Db, marks: OutboxBatch["marks"]): Promise<void> {
  await db.transaction(async (tx) => {
    for (const m of marks) {
      await tx.execute("DELETE FROM sync_outbox WHERE entity = ? AND entity_id = ? AND rowid <= ?", [m.entity, m.entity_id, m.upto]);
    }
  });
}

export interface ApplyResult {
  applied: number;
  renumbered: number;
  parked: number;
}

/**
 * Writes rows that came from the cloud, in one transaction. Foreign keys are
 * checked at commit, so the order rows arrive in does not matter.
 */
export async function applyRemote(db: Db, changes: RowChange[], cursor: number, now: string): Promise<ApplyResult> {
  const tables = new Map((await syncedTables(db)).map((t) => [t.name, t]));
  const result: ApplyResult = { applied: 0, renumbered: 0, parked: 0 };
  await db.transaction(async (tx) => {
    await tx.execute("PRAGMA defer_foreign_keys = ON");
    await tx.execute("UPDATE sync_state SET applying = 1 WHERE id = 1");
    for (const ch of changes) {
      const t = tables.get(ch.entity);
      if (!t) continue; // made by a newer version of the app; it arrives again after this till updates
      try {
        if (ch.op === "delete") {
          await tx.execute(`DELETE FROM ${ident(t.name)} WHERE ${pkWhere(t)}`, keyValues(t, ch.entity_id));
        } else {
          const row = { ...ch.payload! };
          if (NUMBERED[t.name]) result.renumbered += await settleNumber(tx, t, row, now);
          await upsert(tx, t, row);
        }
        result.applied++;
      } catch (e) {
        await tx.execute(
          "INSERT INTO sync_conflict (id, entity, entity_id, payload_json, error, created_at) VALUES (?, ?, ?, ?, ?, ?)",
          [newId(), ch.entity, ch.entity_id, JSON.stringify(ch.payload ?? null), String((e as Error).message ?? e).slice(0, 500), now],
        );
        result.parked++;
      }
    }
    await tx.execute("UPDATE sync_state SET applying = 0, bypass = 0, cursor = MAX(cursor, ?) WHERE id = 1", [cursor]);
  });
  return result;
}

async function upsert(tx: Db, t: TableInfo, row: Record<string, SqlValue>): Promise<void> {
  const skip = new Set(LOCAL_COLUMNS[t.name] ?? []);
  const cols = t.columns.filter((c) => c in row && !skip.has(c));
  const rest = cols.filter((c) => !t.pk.includes(c));
  const values = cols.map((c) => row[c] ?? null);
  const conflict = t.pk.map(ident).join(", ");
  const update = rest.length
    ? `DO UPDATE SET ${rest.map((c) => `${ident(c)} = excluded.${ident(c)}`).join(", ")} WHERE ${rest
        .map((c) => `${ident(t.name)}.${ident(c)} IS NOT excluded.${ident(c)}`)
        .join(" OR ")}`
    : "DO NOTHING";
  await tx.execute(
    `INSERT INTO ${ident(t.name)} (${cols.map(ident).join(", ")}) VALUES (${cols.map(() => "?").join(", ")}) ON CONFLICT (${conflict}) ${update}`,
    values,
  );
}

const before = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  String(a.created_at ?? "") < String(b.created_at ?? "") ||
  (String(a.created_at ?? "") === String(b.created_at ?? "") && String(a.id) < String(b.id));

/**
 * Two tills gave the same number to two documents. The one created first
 * keeps it. If the other is ours we renumber it and send that out; if it
 * belongs to a third till we hold a stand-in number until its maker's fix
 * arrives. Returns how many rows changed number here.
 */
async function settleNumber(tx: Db, t: TableInfo, incoming: Record<string, SqlValue>, now: string): Promise<number> {
  const rule = NUMBERED[t.name]!;
  const col = ident(rule.column);
  const scopeSql = rule.scope ? ` AND ${ident(rule.scope)} = ?` : "";
  const scopeArgs: SqlValue[] = rule.scope ? [incoming[rule.scope] ?? null] : [];
  const holder = await one<Record<string, SqlValue>>(
    tx,
    `SELECT * FROM ${ident(t.name)} WHERE ${col} = ? AND id <> ?${scopeSql}`,
    [incoming[rule.column] ?? null, String(incoming.id), ...scopeArgs],
  );
  if (!holder) return 0;
  const next = async () =>
    ((await one<{ n: number }>(tx, `SELECT COALESCE(MAX(${col}), 0) + 1 AS n FROM ${ident(t.name)} WHERE 1 = 1${scopeSql}`, scopeArgs))!.n);
  if (before(holder, incoming)) {
    incoming[rule.column] = Math.max(await next(), Number(incoming[rule.column]) + 1);
    return 1;
  }
  const n = await next();
  await tx.execute("UPDATE sync_state SET bypass = 1 WHERE id = 1");
  await tx.execute(`UPDATE ${ident(t.name)} SET ${col} = ? WHERE id = ?`, [n, String(holder.id)]);
  await tx.execute("UPDATE sync_state SET bypass = 0 WHERE id = 1");
  const ours = await one(tx, "SELECT 1 FROM sync_own WHERE entity = ? AND entity_id = ?", [t.name, String(holder.id)]);
  if (ours) {
    await tx.execute(
      "INSERT INTO sync_outbox (id, entity, entity_id, op, payload_json, created_at) VALUES (?, ?, ?, 'update', '{}', ?)",
      [newId(), t.name, String(holder.id), now],
    );
  }
  return 1;
}

export async function listConflicts(db: Db): Promise<{ id: string; entity: string; entity_id: string; error: string; created_at: string }[]> {
  return db.select("SELECT id, entity, entity_id, error, created_at FROM sync_conflict ORDER BY created_at DESC LIMIT 100");
}
