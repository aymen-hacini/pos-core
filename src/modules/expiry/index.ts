/**
 * Expiry dates and lots (grocery, cosmetics, butcher, pharmacy shelves).
 *
 * Goods received with a best-before date become a lot. Sales take units out
 * of the lot that expires first (FEFO), refunds put them back into the lot
 * they came from, voids reverse exactly what the sale took. A lot's remaining
 * quantity is always qty - SUM(moves), from an append-only ledger.
 *
 * Lots sit beside the stock ledger, they don't replace it: units received
 * before lots were switched on simply have no date. Quantities use the stock
 * unit (units, or grams for weighed goods).
 */
import { audit } from "../../core/audit";
import type { PosContext } from "../../core/context";
import type { Db } from "../../core/db/types";
import { one, type SqlValue } from "../../core/db/types";
import type { ModuleManifest } from "../../core/modules";
import { requirePermission, type Actor } from "../../core/permissions";
import { assert, assertInt, isoNow, localDate, newId } from "../../core/util";
import { adjustStock, INVENTORY_MANAGE, restock, stockOnHand } from "../inventory";

export const EXPIRY_KEY = "expiry";

const SCHEMA = /* sql */ `
CREATE TABLE stock_lot (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES item(id),
  code TEXT NOT NULL DEFAULT '',
  expires_on TEXT NOT NULL CHECK (expires_on GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_cost INTEGER CHECK (unit_cost IS NULL OR unit_cost >= 0),
  note TEXT NOT NULL DEFAULT '',
  staff_id TEXT REFERENCES staff(id),
  created_at TEXT NOT NULL
);
CREATE INDEX stock_lot_item ON stock_lot(item_id, expires_on);
CREATE INDEX stock_lot_expiry ON stock_lot(expires_on);

-- qty > 0 takes units out of the lot, < 0 puts them back.
-- source_line_id is the original sale line, so refunds and voids find the lots it used.
CREATE TABLE stock_lot_move (
  id TEXT PRIMARY KEY,
  lot_id TEXT NOT NULL REFERENCES stock_lot(id),
  kind TEXT NOT NULL CHECK (kind IN ('sale','refund','void','writeoff')),
  qty INTEGER NOT NULL CHECK (qty <> 0),
  source_line_id TEXT REFERENCES sale_line(id),
  sale_line_id TEXT REFERENCES sale_line(id),
  staff_id TEXT REFERENCES staff(id),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  CHECK (kind = 'writeoff' OR source_line_id IS NOT NULL)
);
CREATE INDEX stock_lot_move_lot ON stock_lot_move(lot_id);
CREATE INDEX stock_lot_move_source ON stock_lot_move(source_line_id);

CREATE TRIGGER stock_lot_move_append_only_u BEFORE UPDATE ON stock_lot_move
BEGIN SELECT RAISE(ABORT, 'lot moves are append-only'); END;
CREATE TRIGGER stock_lot_move_append_only_d BEFORE DELETE ON stock_lot_move
BEGIN SELECT RAISE(ABORT, 'lot moves are append-only'); END;
`;

const REMAINING = "(l.qty - COALESCE((SELECT SUM(m.qty) FROM stock_lot_move m WHERE m.lot_id = l.id), 0))";

async function insertMove(tx: Db, m: { lotId: string; kind: "sale" | "refund" | "void" | "writeoff"; qty: number; sourceLineId?: string | null; saleLineId?: string | null; staffId?: string | null; note?: string; now: string }) {
  await tx.execute(
    "INSERT INTO stock_lot_move (id, lot_id, kind, qty, source_line_id, sale_line_id, staff_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [newId(), m.lotId, m.kind, m.qty, m.sourceLineId ?? null, m.saleLineId ?? null, m.staffId ?? null, m.note ?? "", m.now],
  );
}

/** Lots of an item that still hold units, the first to expire first. */
function openLots(tx: Db, itemId: string) {
  return tx.select<{ id: string; remaining: number }>(
    `SELECT l.id, ${REMAINING} AS remaining FROM stock_lot l
     WHERE l.item_id = ? AND ${REMAINING} > 0 ORDER BY l.expires_on, l.created_at`,
    [itemId],
  );
}

// ---- Checkout hooks ---------------------------------------------------------

async function afterSaleSaved({ tx, saleId, now }: { tx: Db; saleId: string; now: string }): Promise<void> {
  const lines = await tx.select<{ id: string; item_id: string; qty: number; cashier_id: string }>(
    `SELECT l.id, l.item_id, COALESCE(w.grams, l.qty) AS qty, s.cashier_id FROM sale_line l
     JOIN sale s ON s.id = l.sale_id LEFT JOIN sale_line_weight w ON w.line_id = l.id
     WHERE l.sale_id = ? AND l.qty > 0 AND EXISTS (SELECT 1 FROM stock_lot x WHERE x.item_id = l.item_id)`,
    [saleId],
  );
  for (const line of lines) {
    let left = line.qty;
    for (const lot of await openLots(tx, line.item_id)) {
      if (left <= 0) break;
      const take = Math.min(left, lot.remaining);
      await insertMove(tx, { lotId: lot.id, kind: "sale", qty: take, sourceLineId: line.id, saleLineId: line.id, staffId: line.cashier_id, now });
      left -= take;
    }
    // Units beyond the dated lots came from undated stock: nothing to record.
  }
}

/** What a sale line still holds per lot, after earlier refunds. */
function heldByLine(tx: Db, sourceLineId: string) {
  return tx.select<{ lot_id: string; held: number }>(
    `SELECT m.lot_id, SUM(m.qty) AS held FROM stock_lot_move m JOIN stock_lot l ON l.id = m.lot_id
     WHERE m.source_line_id = ? GROUP BY m.lot_id HAVING SUM(m.qty) > 0 ORDER BY MAX(l.expires_on) DESC`,
    [sourceLineId],
  );
}

async function afterRefundSaved({ tx, saleId, now }: { tx: Db; saleId: string; now: string }): Promise<void> {
  const lines = await tx.select<{ id: string; refund_of_line_id: string; qty: number; cashier_id: string }>(
    `SELECT l.id, l.refund_of_line_id, COALESCE(w.grams, l.qty) AS qty, s.cashier_id FROM sale_line l
     JOIN sale s ON s.id = l.sale_id LEFT JOIN sale_line_weight w ON w.line_id = l.id
     WHERE l.sale_id = ? AND l.refund_of_line_id IS NOT NULL`,
    [saleId],
  );
  for (const line of lines) {
    let back = Math.abs(line.qty);
    for (const h of await heldByLine(tx, line.refund_of_line_id)) {
      if (back <= 0) break;
      const put = Math.min(back, h.held);
      await insertMove(tx, { lotId: h.lot_id, kind: "refund", qty: -put, sourceLineId: line.refund_of_line_id, saleLineId: line.id, staffId: line.cashier_id, now });
      back -= put;
    }
  }
}

async function afterSaleVoided({ tx, saleId, staffId, now }: { tx: Db; saleId: string; staffId: string; now: string }): Promise<void> {
  const lines = await tx.select<{ id: string }>("SELECT id FROM sale_line WHERE sale_id = ?", [saleId]);
  for (const line of lines) {
    for (const h of await heldByLine(tx, line.id)) {
      await insertMove(tx, { lotId: h.lot_id, kind: "void", qty: -h.held, sourceLineId: line.id, saleLineId: line.id, staffId, now });
    }
  }
}

export const expiryModule: ModuleManifest = {
  key: EXPIRY_KEY,
  migrations: [
    { id: "expiry/0001", sql: SCHEMA },
    // What is left of a lot is added up on every sale: keep the quantities in the index.
    { id: "expiry/0002", sql: "CREATE INDEX stock_lot_move_qty ON stock_lot_move(lot_id, qty);" },
  ],
  checkout: { afterSaleSaved, afterRefundSaved, afterSaleVoided },
};

// ---- Receiving --------------------------------------------------------------

const DAY_MS = 86_400_000;

export function isDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Whole days from today to the date: 0 = expires today, < 0 = expired. */
export function daysUntil(date: string, today: string): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
}

export function addDays(today: string, days: number): string {
  return new Date(Date.parse(`${today}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export interface LotInput {
  itemId: string;
  qty: number;
  expiresOn: string;
  code?: string;
  unitCost?: number | null;
  note?: string;
}

/**
 * Goods received with a best-before date: stock in (as a restock) plus a lot.
 * Call with a transaction's context to receive several lots at once.
 */
export async function receiveLot(ctx: PosContext, actor: Actor, input: LotInput): Promise<string> {
  await requirePermission(ctx.db, actor, INVENTORY_MANAGE);
  assertInt(input.qty, "invalid_qty");
  assert(input.qty > 0, "invalid_qty");
  assert(isDate(input.expiresOn), "invalid_date");
  const id = newId();
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const txCtx = { ...ctx, db: tx };
    await restock(txCtx, actor, { itemId: input.itemId, qty: input.qty, unitCost: input.unitCost ?? null, note: input.note });
    await tx.execute(
      "INSERT INTO stock_lot (id, item_id, code, expires_on, qty, unit_cost, note, staff_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, input.itemId, input.code?.trim() ?? "", input.expiresOn, input.qty, input.unitCost ?? null, input.note?.trim() ?? "", actor.id, now],
    );
  });
  return id;
}

// ---- Reading ----------------------------------------------------------------

export interface LotRow {
  id: string;
  item_id: string;
  name_fr: string;
  name_ar: string;
  weighed: number;
  code: string;
  expires_on: string;
  qty: number;
  remaining: number;
  unit_cost: number | null;
  cost: number | null;
  created_at: string;
}

const LOT_SELECT = `SELECT l.id, l.item_id, i.name_fr, i.name_ar, (iw.item_id IS NOT NULL) AS weighed, l.code, l.expires_on, l.qty,
  ${REMAINING} AS remaining, l.unit_cost, i.cost, l.created_at
  FROM stock_lot l JOIN item i ON i.id = l.item_id LEFT JOIN item_weight iw ON iw.item_id = l.item_id`;

/**
 * Lots still holding units that expire within `days` (expired ones included),
 * the first to expire first. days = null lists every open lot.
 */
export function listLots(ctx: PosContext, opts: { days?: number | null; search?: string } = {}): Promise<LotRow[]> {
  const today = localDate(ctx.clock.now());
  const where = [`${REMAINING} > 0`, "i.deleted_at IS NULL"];
  const args: SqlValue[] = [];
  if (opts.days != null) { where.push("l.expires_on <= ?"); args.push(addDays(today, opts.days)); }
  const s = opts.search?.trim().toLowerCase();
  if (s) { where.push("(lower(i.name_fr) LIKE ? OR i.name_ar LIKE ? OR lower(l.code) LIKE ?)"); args.push(`%${s}%`, `%${s}%`, `%${s}%`); }
  return ctx.db.select<LotRow>(`${LOT_SELECT} WHERE ${where.join(" AND ")} ORDER BY l.expires_on, l.created_at LIMIT 500`, args);
}

export function itemLots(db: Db, itemId: string): Promise<LotRow[]> {
  return db.select<LotRow>(`${LOT_SELECT} WHERE l.item_id = ? ORDER BY l.expires_on DESC, l.created_at DESC LIMIT 100`, [itemId]);
}

/** Next expiry per item (the first open lot), for the stock list and the checkout warning. */
export async function nextExpiryMap(db: Db): Promise<Map<string, string>> {
  const rows = await db.select<{ item_id: string; expires_on: string }>(
    `SELECT l.item_id, MIN(l.expires_on) AS expires_on FROM stock_lot l WHERE ${REMAINING} > 0 GROUP BY l.item_id`,
  );
  return new Map(rows.map((r) => [r.item_id, r.expires_on]));
}

export interface ExpirySummary { expired: number; soon: number; valueAtRisk: number }

/** Counts for the badge: lots past their date, lots expiring within `days`, and their cost value. */
export async function expirySummary(ctx: PosContext, days = 30): Promise<ExpirySummary> {
  const today = localDate(ctx.clock.now());
  const lots = await listLots(ctx, { days });
  let expired = 0, soon = 0, valueAtRisk = 0;
  for (const l of lots) {
    if (l.expires_on < today) expired++; else soon++;
    const cost = l.unit_cost ?? l.cost;
    if (cost != null) valueAtRisk += l.weighed ? Math.round((cost * l.remaining) / 1000) : cost * l.remaining;
  }
  return { expired, soon, valueAtRisk };
}

// ---- Write-off --------------------------------------------------------------

/**
 * Takes what is left of a lot off the shelf (expired, damaged, returned to the
 * supplier). The stock goes down too, but never below zero: units already
 * counted out by a stock count are not removed twice.
 */
export async function writeOffLot(ctx: PosContext, actor: Actor, input: { lotId: string; reason: string }): Promise<number> {
  await requirePermission(ctx.db, actor, INVENTORY_MANAGE);
  assert(input.reason.trim(), "reason_required");
  const now = isoNow(ctx.clock);
  return ctx.db.transaction(async (tx) => {
    const lot = await one<{ id: string; item_id: string; code: string; expires_on: string; remaining: number }>(
      tx, `SELECT l.id, l.item_id, l.code, l.expires_on, ${REMAINING} AS remaining FROM stock_lot l WHERE l.id = ?`, [input.lotId],
    );
    assert(lot, "not_found");
    assert(lot.remaining > 0, "lot_empty");
    const label = [lot.code, lot.expires_on].filter(Boolean).join(" · ");
    await insertMove(tx, { lotId: lot.id, kind: "writeoff", qty: lot.remaining, staffId: actor.id, note: input.reason.trim(), now });
    const onHand = await stockOnHand(tx, lot.item_id);
    const out = Math.min(lot.remaining, Math.max(0, onHand));
    if (out > 0) await adjustStock({ ...ctx, db: tx }, actor, { itemId: lot.item_id, delta: -out, reason: `${input.reason.trim()} (${label})` });
    await audit(tx, { staffId: actor.id, action: "lot.writeoff", entity: "item", entityId: lot.item_id, after: { lot: lot.id, qty: lot.remaining, reason: input.reason.trim() }, now });
    return lot.remaining;
  });
}
