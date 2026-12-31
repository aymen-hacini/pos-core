/**
 * Inventory module (stock levels for products).
 *
 * Adds: an append-only stock movement ledger, a minimum level per item, and
 * stock taken out by sales, put back by refunds and voids. Stock on hand is
 * always SUM(qty_delta) of the ledger, so it can be rebuilt and audited.
 *
 * Only items with item.track_stock = 1 move stock. Selling below zero is
 * allowed: a shop that forgot to enter a delivery must still be able to sell,
 * and the screen shows the negative count so someone fixes it.
 */
import { audit } from "../../core/audit";
import type { PosContext } from "../../core/context";
import type { Db } from "../../core/db/types";
import { one, scalar } from "../../core/db/types";
import type { ModuleManifest } from "../../core/modules";
import { requirePermission, type Actor } from "../../core/permissions";
import { assert, assertInt, isoNow, newId } from "../../core/util";
import { REORDER_SCHEMA } from "./reorder";

export const INVENTORY_KEY = "inventory";
export const INVENTORY_MANAGE = "inventory.manage";

const SCHEMA = /* sql */ `
CREATE TABLE stock_setting (
  item_id TEXT PRIMARY KEY REFERENCES item(id),
  min_qty INTEGER NOT NULL DEFAULT 0 CHECK (min_qty >= 0),
  updated_at TEXT NOT NULL
);

-- qty_delta > 0 adds stock, < 0 takes it out. unit_cost only on restocks.
CREATE TABLE stock_movement (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES item(id),
  kind TEXT NOT NULL CHECK (kind IN ('sale','refund','void','restock','adjust','count')),
  qty_delta INTEGER NOT NULL CHECK (qty_delta <> 0),
  unit_cost INTEGER CHECK (unit_cost IS NULL OR unit_cost >= 0),
  sale_id TEXT REFERENCES sale(id),
  sale_line_id TEXT REFERENCES sale_line(id),
  staff_id TEXT REFERENCES staff(id),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  CHECK (kind NOT IN ('sale','refund','void') OR sale_line_id IS NOT NULL),
  CHECK (kind <> 'restock' OR qty_delta > 0)
);
CREATE INDEX stock_movement_item ON stock_movement(item_id, created_at);
CREATE INDEX stock_movement_sale ON stock_movement(sale_id);

CREATE TRIGGER stock_movement_append_only_u BEFORE UPDATE ON stock_movement
BEGIN SELECT RAISE(ABORT, 'stock movements are append-only'); END;
CREATE TRIGGER stock_movement_append_only_d BEFORE DELETE ON stock_movement
BEGIN SELECT RAISE(ABORT, 'stock movements are append-only'); END;
`;

export type MovementKind = "sale" | "refund" | "void" | "restock" | "adjust" | "count";

// ---- Checkout hooks ---------------------------------------------------------

async function insertMovement(
  tx: Db,
  m: { itemId: string; kind: MovementKind; qty: number; unitCost?: number | null; saleId?: string | null; saleLineId?: string | null; staffId?: string | null; note?: string; now: string },
): Promise<void> {
  await tx.execute(
    `INSERT INTO stock_movement (id, item_id, kind, qty_delta, unit_cost, sale_id, sale_line_id, staff_id, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [newId(), m.itemId, m.kind, m.qty, m.unitCost ?? null, m.saleId ?? null, m.saleLineId ?? null, m.staffId ?? null, m.note ?? "", m.now],
  );
}

/** Lines of a sale whose item tracks stock right now. Weighed goods move by their grams. */
function trackedLines(tx: Db, saleId: string) {
  return tx.select<{ id: string; item_id: string; qty: number; cashier_id: string }>(
    `SELECT l.id, l.item_id, COALESCE(w.grams, l.qty) AS qty, s.cashier_id FROM sale_line l
     JOIN sale s ON s.id = l.sale_id JOIN item i ON i.id = l.item_id
     LEFT JOIN sale_line_weight w ON w.line_id = l.id
     WHERE l.sale_id = ? AND i.track_stock = 1`,
    [saleId],
  );
}

async function afterSaleSaved({ tx, saleId, now }: { tx: Db; saleId: string; now: string }): Promise<void> {
  for (const l of await trackedLines(tx, saleId)) {
    await insertMovement(tx, { itemId: l.item_id, kind: "sale", qty: -l.qty, saleId, saleLineId: l.id, staffId: l.cashier_id, now });
  }
}

/**
 * Refund lines carry negative qty, so -qty puts the units back on the shelf.
 * Only lines whose original sale took stock out put it back.
 */
async function afterRefundSaved({ tx, saleId, now }: { tx: Db; saleId: string; now: string }): Promise<void> {
  const lines = await tx.select<{ id: string; item_id: string; qty: number; cashier_id: string }>(
    `SELECT l.id, l.item_id, COALESCE(w.grams, l.qty) AS qty, s.cashier_id FROM sale_line l JOIN sale s ON s.id = l.sale_id
     LEFT JOIN sale_line_weight w ON w.line_id = l.id
     WHERE l.sale_id = ? AND l.item_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM stock_movement m WHERE m.sale_line_id = l.refund_of_line_id AND m.kind = 'sale')`,
    [saleId],
  );
  for (const l of lines) {
    await insertMovement(tx, { itemId: l.item_id, kind: "refund", qty: -l.qty, saleId, saleLineId: l.id, staffId: l.cashier_id, now });
  }
}

/** A void reverses exactly what the sale took out, even if tracking was switched off since. */
async function afterSaleVoided({ tx, saleId, staffId, now }: { tx: Db; saleId: string; staffId: string; now: string }): Promise<void> {
  const moved = await tx.select<{ item_id: string; sale_line_id: string; qty_delta: number }>(
    "SELECT item_id, sale_line_id, qty_delta FROM stock_movement WHERE sale_id = ? AND kind = 'sale'",
    [saleId],
  );
  for (const m of moved) {
    await insertMovement(tx, { itemId: m.item_id, kind: "void", qty: -m.qty_delta, saleId, saleLineId: m.sale_line_id, staffId, now });
  }
}

/** Refunds look a movement up by its sale line; the stock screens add up one item's movements. */
const INDEXES = /* sql */ `
CREATE INDEX stock_movement_line ON stock_movement(sale_line_id) WHERE sale_line_id IS NOT NULL;
CREATE INDEX stock_movement_qty ON stock_movement(item_id, qty_delta);
CREATE INDEX stock_movement_by_hand ON stock_movement(created_at) WHERE kind IN ('adjust','count');
`;

export const inventoryModule: ModuleManifest = {
  key: INVENTORY_KEY,
  migrations: [{ id: "inventory/0001", sql: SCHEMA }, { id: "inventory/0002", sql: REORDER_SCHEMA }, { id: "inventory/0003", sql: INDEXES }],
  permissions: [{ action: INVENTORY_MANAGE, roles: ["manager"] }],
  checkout: { afterSaleSaved, afterRefundSaved, afterSaleVoided },
};

// ---- Reading stock ----------------------------------------------------------

export interface StockRow {
  item_id: string;
  barcode: string | null;
  name_ar: string;
  name_fr: string;
  category_id: string | null;
  cost: number | null;
  price: number;
  track_stock: number;
  qty: number;
  min_qty: number;
  last_movement_at: string | null;
  /** Sold by weight: qty and min_qty are grams, cost and price are per kilo. */
  weighed: number;
}

export type StockStatus = "ok" | "low" | "out";

export function stockStatus(r: { qty: number; min_qty: number }): StockStatus {
  if (r.qty <= 0) return "out";
  if (r.qty <= r.min_qty) return "low";
  return "ok";
}

/** Every active product with its stock. tracked = only items that track stock. */
export function listStock(ctx: PosContext, opts: { trackedOnly?: boolean; search?: string } = {}): Promise<StockRow[]> {
  // A model with sizes and colours holds no stock itself: its variants do.
  const where = ["i.deleted_at IS NULL", "i.active = 1", "i.kind = 'product'",
    "NOT EXISTS (SELECT 1 FROM item_variant v JOIN item c ON c.id = v.item_id WHERE v.parent_id = i.id AND c.deleted_at IS NULL)"];
  const params: string[] = [];
  if (opts.trackedOnly) where.push("i.track_stock = 1");
  if (opts.search?.trim()) {
    const q = opts.search.trim();
    where.push("(i.name_ar LIKE ? OR i.name_fr LIKE ? OR i.barcode LIKE ?)");
    params.push(`%${q}%`, `%${q}%`, `${q}%`);
  }
  return ctx.db.select<StockRow>(
    `SELECT i.id AS item_id, i.barcode, i.name_ar, i.name_fr, i.category_id, i.cost, i.price, i.track_stock,
       COALESCE((SELECT SUM(qty_delta) FROM stock_movement m WHERE m.item_id = i.id), 0) AS qty,
       COALESCE(ss.min_qty, 0) AS min_qty,
       (SELECT MAX(created_at) FROM stock_movement m WHERE m.item_id = i.id) AS last_movement_at,
       EXISTS (SELECT 1 FROM item_weight w WHERE w.item_id = i.id) AS weighed
     FROM item i LEFT JOIN stock_setting ss ON ss.item_id = i.id
     WHERE ${where.join(" AND ")}
     ORDER BY i.track_stock DESC, i.sort_order, i.name_fr`,
    params,
  );
}

/** Tracked items at or below their minimum (or out). */
export async function lowStock(ctx: PosContext): Promise<StockRow[]> {
  return (await listStock(ctx, { trackedOnly: true })).filter((r) => stockStatus(r) !== "ok");
}

export function stockOnHand(db: Db, itemId: string): Promise<number> {
  return scalar<number>(db, "SELECT COALESCE(SUM(qty_delta), 0) FROM stock_movement WHERE item_id = ?", [itemId]);
}

/** Quantities for tracked items, keyed by item id (for checkout tiles). */
export async function stockMap(db: Db): Promise<Map<string, { qty: number; min_qty: number }>> {
  const rows = await db.select<{ item_id: string; qty: number; min_qty: number }>(
    `SELECT i.id AS item_id, COALESCE((SELECT SUM(qty_delta) FROM stock_movement m WHERE m.item_id = i.id), 0) AS qty,
       COALESCE(ss.min_qty, 0) AS min_qty
     FROM item i LEFT JOIN stock_setting ss ON ss.item_id = i.id
     WHERE i.track_stock = 1 AND i.deleted_at IS NULL`,
  );
  return new Map(rows.map((r) => [r.item_id, { qty: r.qty, min_qty: r.min_qty }]));
}

export interface StockValue {
  items: number;
  units: number;
  /** Units x cost, for items that have a cost. */
  costValue: number;
  /** Units x price. */
  retailValue: number;
  /** Tracked items with no cost entered. */
  missingCost: number;
}

export async function stockValue(ctx: PosContext): Promise<StockValue> {
  const rows = (await listStock(ctx, { trackedOnly: true })).filter((r) => r.qty > 0);
  // Weighed goods: grams x price per kilo.
  const amount = (r: StockRow, perUnit: number) => (r.weighed ? Math.round((r.qty * perUnit) / 1000) : r.qty * perUnit);
  return {
    items: rows.length,
    units: rows.filter((r) => !r.weighed).reduce((s, r) => s + r.qty, 0),
    costValue: rows.reduce((s, r) => s + amount(r, r.cost ?? 0), 0),
    retailValue: rows.reduce((s, r) => s + amount(r, r.price), 0),
    missingCost: rows.filter((r) => r.cost == null).length,
  };
}

export interface MovementRow {
  id: string;
  kind: MovementKind;
  qty_delta: number;
  unit_cost: number | null;
  sale_number: string | null;
  staff_name: string | null;
  note: string;
  created_at: string;
  /** Stock right after this movement. */
  balance: number;
}

export async function itemMovements(ctx: PosContext, itemId: string, limit = 200): Promise<MovementRow[]> {
  return ctx.db.select<MovementRow>(
    `SELECT m.id, m.kind, m.qty_delta, m.unit_cost, s.number AS sale_number, st.name AS staff_name, m.note, m.created_at,
       SUM(m.qty_delta) OVER (ORDER BY m.created_at, m.rowid) AS balance
     FROM stock_movement m LEFT JOIN sale s ON s.id = m.sale_id LEFT JOIN staff st ON st.id = m.staff_id
     WHERE m.item_id = ?
     ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`,
    [itemId, limit],
  );
}

// ---- Changing stock ---------------------------------------------------------

async function requireProduct(tx: Db, itemId: string): Promise<{ id: string; track_stock: number; cost: number | null }> {
  const item = await one<{ id: string; kind: string; track_stock: number; cost: number | null; deleted_at: string | null }>(
    tx, "SELECT id, kind, track_stock, cost, deleted_at FROM item WHERE id = ?", [itemId],
  );
  assert(item && !item.deleted_at, "not_found");
  assert(item.kind === "product", "stock_products_only");
  return item;
}

/** Turns stock tracking on or off and sets the low-stock level. */
export async function setStockSettings(ctx: PosContext, actor: Actor, itemId: string, input: { track: boolean; minQty: number }): Promise<void> {
  await requirePermission(ctx.db, actor, INVENTORY_MANAGE);
  assertInt(input.minQty, "invalid_qty");
  assert(input.minQty >= 0, "invalid_qty");
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const item = await requireProduct(tx, itemId);
    await tx.execute("UPDATE item SET track_stock = ?, updated_at = ? WHERE id = ?", [input.track ? 1 : 0, now, itemId]);
    await tx.execute(
      `INSERT INTO stock_setting (item_id, min_qty, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(item_id) DO UPDATE SET min_qty = excluded.min_qty, updated_at = excluded.updated_at`,
      [itemId, input.minQty, now],
    );
    if (item.track_stock !== (input.track ? 1 : 0)) {
      await audit(tx, { staffId: actor.id, action: "stock.tracking", entity: "item", entityId: itemId, before: { track: item.track_stock === 1 }, after: { track: input.track }, now });
    }
  });
}

/**
 * Goods received. unitCost (optional) becomes the item's cost, so margins and
 * stock value follow the latest purchase price.
 */
export async function restock(ctx: PosContext, actor: Actor, input: { itemId: string; qty: number; unitCost?: number | null; note?: string }): Promise<void> {
  await requirePermission(ctx.db, actor, INVENTORY_MANAGE);
  assertInt(input.qty, "invalid_qty");
  assert(input.qty > 0, "invalid_qty");
  if (input.unitCost != null) { assertInt(input.unitCost); assert(input.unitCost >= 0, "invalid_amount"); }
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const item = await requireProduct(tx, input.itemId);
    // Receiving goods implies the shop wants to count them.
    if (!item.track_stock) await tx.execute("UPDATE item SET track_stock = 1, updated_at = ? WHERE id = ?", [now, input.itemId]);
    await insertMovement(tx, { itemId: input.itemId, kind: "restock", qty: input.qty, unitCost: input.unitCost ?? null, staffId: actor.id, note: input.note?.trim() ?? "", now });
    if (input.unitCost != null && input.unitCost !== item.cost) {
      await tx.execute("UPDATE item SET cost = ?, updated_at = ? WHERE id = ?", [input.unitCost, now, input.itemId]);
      await audit(tx, { staffId: actor.id, action: "item.cost_change", entity: "item", entityId: input.itemId, before: { cost: item.cost }, after: { cost: input.unitCost }, now });
    }
  });
}

/** Breakage, theft, own use, gift: a signed change with a required reason. */
export async function adjustStock(ctx: PosContext, actor: Actor, input: { itemId: string; delta: number; reason: string }): Promise<void> {
  await requirePermission(ctx.db, actor, INVENTORY_MANAGE);
  assertInt(input.delta, "invalid_qty");
  assert(input.delta !== 0, "invalid_qty");
  assert(input.reason.trim(), "reason_required");
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    await requireProduct(tx, input.itemId);
    await insertMovement(tx, { itemId: input.itemId, kind: "adjust", qty: input.delta, staffId: actor.id, note: input.reason.trim(), now });
    await audit(tx, { staffId: actor.id, action: "stock.adjust", entity: "item", entityId: input.itemId, after: { delta: input.delta, reason: input.reason.trim() }, now });
  });
}

/**
 * Stock count: the owner types what is on the shelf and the difference is
 * written as one movement. Returns the difference (0 = nothing written).
 */
export async function countStock(ctx: PosContext, actor: Actor, input: { itemId: string; counted: number; note?: string }): Promise<number> {
  await requirePermission(ctx.db, actor, INVENTORY_MANAGE);
  assertInt(input.counted, "invalid_qty");
  assert(input.counted >= 0, "invalid_qty");
  const now = isoNow(ctx.clock);
  return ctx.db.transaction(async (tx) => {
    const item = await requireProduct(tx, input.itemId);
    if (!item.track_stock) await tx.execute("UPDATE item SET track_stock = 1, updated_at = ? WHERE id = ?", [now, input.itemId]);
    const onHand = await stockOnHand(tx, input.itemId);
    const diff = input.counted - onHand;
    if (diff !== 0) {
      await insertMovement(tx, { itemId: input.itemId, kind: "count", qty: diff, staffId: actor.id, note: input.note?.trim() ?? "", now });
      await audit(tx, { staffId: actor.id, action: "stock.count", entity: "item", entityId: input.itemId, before: { qty: onHand }, after: { qty: input.counted }, now });
    }
    return diff;
  });
}
