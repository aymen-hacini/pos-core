/**
 * Tables module (cafés, restaurants, fast food with seating).
 *
 * Shows at a glance how many tables are free, occupied or reserved. A table's
 * open order is a checkout tab tied to it (see src/modules/tabs); paying that
 * tab frees the table. Kitchen tickets and full table service come later.
 *
 * Status is stored here so the counts survive a restart and, later, sync to
 * the owner's phone. History of who sat where is not kept: sales already are.
 */
import { audit } from "../../core/audit";
import type { PosContext } from "../../core/context";
import type { Db } from "../../core/db/types";
import { one } from "../../core/db/types";
import type { ModuleManifest } from "../../core/modules";
import { ACTIONS, requirePermission, type Actor } from "../../core/permissions";
import { assert, assertInt, isoNow, newId } from "../../core/util";

export const TABLES_KEY = "tables";
export const TABLES_MANAGE = "tables.manage";

const SCHEMA = /* sql */ `
CREATE TABLE dining_table (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  seats INTEGER NOT NULL DEFAULT 4 CHECK (seats BETWEEN 1 AND 50),
  area TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'free' CHECK (status IN ('free','occupied','reserved')),
  status_since TEXT NOT NULL,
  reserved_name TEXT NOT NULL DEFAULT '',
  reserved_phone TEXT NOT NULL DEFAULT '',
  reserved_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  CHECK (status = 'reserved' OR (reserved_name = '' AND reserved_phone = '' AND reserved_at = ''))
);
CREATE UNIQUE INDEX dining_table_name ON dining_table(name) WHERE deleted_at IS NULL;
`;

export const tablesModule: ModuleManifest = {
  key: TABLES_KEY,
  migrations: [{ id: "tables/0001", sql: SCHEMA }],
  permissions: [{ action: TABLES_MANAGE, roles: ["manager"] }],
};

export type TableStatus = "free" | "occupied" | "reserved";

export interface DiningTable {
  id: string;
  name: string;
  seats: number;
  area: string;
  sort_order: number;
  status: TableStatus;
  status_since: string;
  reserved_name: string;
  reserved_phone: string;
  /** Free text the staff typed, usually a time like "20:30". */
  reserved_at: string;
}

const COLS = "id, name, seats, area, sort_order, status, status_since, reserved_name, reserved_phone, reserved_at";

export function listTables(ctx: PosContext): Promise<DiningTable[]> {
  return ctx.db.select<DiningTable>(
    `SELECT ${COLS} FROM dining_table WHERE deleted_at IS NULL ORDER BY sort_order, length(name), name`,
  );
}

export function getTable(db: Db, id: string): Promise<DiningTable | undefined> {
  return one<DiningTable>(db, `SELECT ${COLS} FROM dining_table WHERE id = ? AND deleted_at IS NULL`, [id]);
}

export interface TableCounts {
  free: number;
  occupied: number;
  reserved: number;
  total: number;
}

export function countTables(tables: Pick<DiningTable, "status">[]): TableCounts {
  const c = { free: 0, occupied: 0, reserved: 0, total: tables.length };
  for (const t of tables) c[t.status]++;
  return c;
}

// ---- Floor setup (managers) -------------------------------------------------

export async function saveTable(ctx: PosContext, actor: Actor, input: { id?: string; name: string; seats: number; area?: string }): Promise<string> {
  await requirePermission(ctx.db, actor, TABLES_MANAGE);
  const name = input.name.trim();
  assert(name, "name_required");
  assertInt(input.seats, "invalid_qty");
  assert(input.seats >= 1 && input.seats <= 50, "invalid_qty");
  const now = isoNow(ctx.clock);
  const id = input.id ?? newId();
  await ctx.db.transaction(async (tx) => {
    const clash = await one<{ id: string }>(tx, "SELECT id FROM dining_table WHERE name = ? AND deleted_at IS NULL AND id <> ?", [name, id]);
    assert(!clash, "table_name_taken");
    if (input.id) {
      const res = await tx.execute("UPDATE dining_table SET name = ?, seats = ?, area = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL", [name, input.seats, input.area?.trim() ?? "", now, id]);
      assert(res.changes === 1, "not_found");
    } else {
      await tx.execute(
        `INSERT INTO dining_table (id, name, seats, area, sort_order, status, status_since, created_at, updated_at)
         VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM dining_table), 'free', ?, ?, ?)`,
        [id, name, input.seats, input.area?.trim() ?? "", now, now, now],
      );
    }
  });
  return id;
}

/** Quick floor setup: adds tables named start..start+count-1 that do not exist yet. */
export async function addNumberedTables(ctx: PosContext, actor: Actor, count: number, seats = 4): Promise<number> {
  await requirePermission(ctx.db, actor, TABLES_MANAGE);
  assertInt(count, "invalid_qty");
  assert(count >= 1 && count <= 100, "invalid_qty");
  const existing = new Set((await listTables(ctx)).map((t) => t.name));
  let added = 0;
  for (let n = 1; added < count && n <= 500; n++) {
    if (existing.has(String(n))) continue;
    await saveTable(ctx, actor, { name: String(n), seats });
    added++;
  }
  return added;
}

export async function deleteTable(ctx: PosContext, actor: Actor, id: string): Promise<void> {
  await requirePermission(ctx.db, actor, TABLES_MANAGE);
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const t = await getTable(tx, id);
    assert(t, "not_found");
    assert(t.status !== "occupied", "table_occupied");
    await tx.execute("UPDATE dining_table SET deleted_at = ?, updated_at = ? WHERE id = ?", [now, now, id]);
    await audit(tx, { staffId: actor.id, action: "table.delete", entity: "dining_table", entityId: id, before: { name: t.name }, now });
  });
}

// ---- Service (anyone who can sell) -----------------------------------------

async function setStatus(ctx: PosContext, actor: Actor, id: string, from: TableStatus[], to: TableStatus, reservation?: { name: string; phone: string; at: string }): Promise<DiningTable> {
  await requirePermission(ctx.db, actor, ACTIONS.saleCreate);
  const now = isoNow(ctx.clock);
  return ctx.db.transaction(async (tx) => {
    const t = await getTable(tx, id);
    assert(t, "not_found");
    if (t.status === to && !reservation) return t;
    assert(from.includes(t.status), `table_${t.status}`);
    const r = reservation ?? { name: "", phone: "", at: "" };
    await tx.execute(
      `UPDATE dining_table SET status = ?, status_since = ?, reserved_name = ?, reserved_phone = ?, reserved_at = ?, updated_at = ? WHERE id = ?`,
      [to, now, r.name, r.phone, r.at, now, id],
    );
    return (await getTable(tx, id))!;
  });
}

/** Guests sit down (walk-in or the reservation arrived). */
export function seatTable(ctx: PosContext, actor: Actor, id: string): Promise<DiningTable> {
  return setStatus(ctx, actor, id, ["free", "reserved"], "occupied");
}

/** Guests left (the order was paid, or the table is cleared by hand). */
export function freeTable(ctx: PosContext, actor: Actor, id: string): Promise<DiningTable> {
  return setStatus(ctx, actor, id, ["occupied", "reserved"], "free");
}

export function reserveTable(ctx: PosContext, actor: Actor, id: string, input: { name: string; phone?: string; at?: string }): Promise<DiningTable> {
  const name = input.name.trim();
  assert(name, "name_required");
  return setStatus(ctx, actor, id, ["free", "reserved"], "reserved", { name, phone: input.phone?.trim() ?? "", at: input.at?.trim() ?? "" });
}
