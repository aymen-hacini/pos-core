/**
 * Smart reorder: how much of each product to order, from how fast it goes
 * and what is on the shelf, grouped by the supplier who last delivered it.
 *
 * Usage counts everything that took stock out over the last weeks: sales
 * (net of refunds and voids), breakage, and stock counts that found less.
 * That last part makes it work for ingredients too (coffee, flour, oil): a
 * café that counts its coffee every week gets a reorder for it even though
 * coffee beans are never sold as such.
 *
 * Suggested = enough for `cover` days at the current pace, plus the minimum
 * level as a safety stock, minus what is on hand.
 *
 * Bakeries get a production plan instead: how many of each to bake for a
 * day, from what sold on the same weekday the last 4 weeks, plus the
 * pre-orders already taken for that day.
 *
 * An order sent to a supplier is kept (supplier_order), so the delivery form
 * can be filled from it when the goods arrive.
 */
import type { PosContext } from "../../core/context";
import { one, scalar } from "../../core/db/types";
import { requirePermission, type Actor } from "../../core/permissions";
import { assert, assertInt, isoNow, localDate, newId } from "../../core/util";
import { INVENTORY_MANAGE } from "./index";

export const REORDER_SCHEMA = /* sql */ `
CREATE TABLE supplier_order (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  supplier_id TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','received','cancelled')),
  lines_json TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  staff_id TEXT REFERENCES staff(id),
  purchase_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX supplier_order_supplier ON supplier_order(supplier_id, status);
`;

export interface ReorderRow {
  item_id: string;
  name_ar: string;
  name_fr: string;
  barcode: string | null;
  weighed: number;
  /** On hand (grams for weighed goods). */
  qty: number;
  min_qty: number;
  /** Taken out over the window. */
  used: number;
  per_day: number;
  /** Days until the shelf is empty at this pace (null: not moving). */
  days_left: number | null;
  suggested: number;
  cost: number | null;
  supplier_id: string | null;
  supplier_name: string | null;
  supplier_phone: string | null;
}

export interface ReorderOptions {
  /** Days of history to measure the pace (default 28). */
  window?: number;
  /** Days the order should last (default 7). */
  cover?: number;
  /** Include items that need nothing (default false). */
  all?: boolean;
}

/** Rounds a suggestion to something a supplier sells: whole units, or half kilos for weighed goods. */
function roundUp(n: number, weighed: boolean): number {
  if (n <= 0) return 0;
  return weighed ? Math.ceil(n / 500) * 500 : Math.ceil(n);
}

export async function reorderSuggestions(ctx: PosContext, opts: ReorderOptions = {}): Promise<ReorderRow[]> {
  const window = opts.window ?? 28;
  const cover = opts.cover ?? 7;
  const now = ctx.clock.now();
  const since = new Date(now.getTime() - window * 86400_000).toISOString();
  const rows = await ctx.db.select<Omit<ReorderRow, "per_day" | "days_left" | "suggested"> & { first_at: string | null }>(
    `SELECT i.id AS item_id, i.name_ar, i.name_fr, i.barcode, i.cost,
       EXISTS (SELECT 1 FROM item_weight w WHERE w.item_id = i.id) AS weighed,
       COALESCE((SELECT SUM(qty_delta) FROM stock_movement m WHERE m.item_id = i.id), 0) AS qty,
       COALESCE(ss.min_qty, 0) AS min_qty,
       -COALESCE((SELECT SUM(qty_delta) FROM stock_movement m WHERE m.item_id = i.id AND m.created_at >= ? AND m.kind <> 'restock'), 0) AS used,
       (SELECT MIN(created_at) FROM stock_movement m WHERE m.item_id = i.id) AS first_at,
       sup.id AS supplier_id, sup.name AS supplier_name, sup.phone AS supplier_phone
     FROM item i
     LEFT JOIN stock_setting ss ON ss.item_id = i.id
     LEFT JOIN supplier sup ON sup.id = (
       SELECT p.supplier_id FROM purchase_line pl JOIN purchase p ON p.id = pl.purchase_id
       WHERE pl.item_id = i.id ORDER BY p.created_at DESC LIMIT 1) AND sup.deleted_at IS NULL
     WHERE i.track_stock = 1 AND i.deleted_at IS NULL AND i.active = 1 AND i.kind = 'product'`,
    [since],
  );
  const out: ReorderRow[] = [];
  for (const r of rows) {
    // A product stocked a week ago has a week of history, not four.
    const age = r.first_at ? Math.max(7, (now.getTime() - new Date(r.first_at).getTime()) / 86400_000) : window;
    const used = Math.max(0, r.used);
    const perDay = used / Math.min(window, age);
    const target = perDay * cover + r.min_qty;
    const suggested = roundUp(target - r.qty, !!r.weighed);
    if (!opts.all && suggested <= 0) continue;
    const { first_at: _, ...rest } = r;
    out.push({
      ...rest, used, per_day: Math.round(perDay * 10) / 10, suggested,
      days_left: perDay > 0 ? Math.max(0, Math.floor(r.qty / perDay)) : null,
    });
  }
  // Soonest empty first; products not moving at all last.
  return out.sort((a, b) => (a.days_left ?? 9999) - (b.days_left ?? 9999) || a.name_fr.localeCompare(b.name_fr));
}

// ---- Orders sent to suppliers -------------------------------------------------

export interface OrderLine { itemId: string; name_fr: string; name_ar: string; qty: number; weighed?: boolean; unitCost?: number | null }

export interface SupplierOrder {
  id: string;
  number: number;
  supplier_id: string | null;
  supplier_name: string | null;
  status: "open" | "received" | "cancelled";
  lines: OrderLine[];
  note: string;
  created_at: string;
}

export async function createSupplierOrder(ctx: PosContext, actor: Actor, input: { supplierId: string | null; lines: OrderLine[]; note?: string }): Promise<{ id: string; number: number }> {
  await requirePermission(ctx.db, actor, INVENTORY_MANAGE);
  const lines = input.lines.filter((l) => l.qty > 0);
  assert(lines.length > 0, "empty_cart");
  for (const l of lines) assertInt(l.qty, "invalid_qty");
  const id = newId();
  const now = isoNow(ctx.clock);
  return ctx.db.transaction(async (tx) => {
    const number = (await scalar<number>(tx, "SELECT COALESCE(MAX(number), 0) + 1 FROM supplier_order"))!;
    await tx.execute(
      "INSERT INTO supplier_order (id, number, supplier_id, lines_json, note, staff_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [id, number, input.supplierId, JSON.stringify(lines), input.note?.trim() ?? "", actor.id, now, now],
    );
    return { id, number };
  });
}

export async function listSupplierOrders(ctx: PosContext, opts: { supplierId?: string; open?: boolean } = {}): Promise<SupplierOrder[]> {
  const where = ["1 = 1"];
  const params: string[] = [];
  if (opts.supplierId) { where.push("o.supplier_id = ?"); params.push(opts.supplierId); }
  if (opts.open) where.push("o.status = 'open'");
  const rows = await ctx.db.select<Omit<SupplierOrder, "lines"> & { lines_json: string }>(
    `SELECT o.id, o.number, o.supplier_id, s.name AS supplier_name, o.status, o.lines_json, o.note, o.created_at
     FROM supplier_order o LEFT JOIN supplier s ON s.id = o.supplier_id WHERE ${where.join(" AND ")} ORDER BY o.created_at DESC LIMIT 100`,
    params,
  );
  return rows.map(({ lines_json, ...r }) => ({ ...r, lines: JSON.parse(lines_json) as OrderLine[] }));
}

export async function closeSupplierOrder(ctx: PosContext, actor: Actor, id: string, status: "received" | "cancelled", purchaseId?: string): Promise<void> {
  await requirePermission(ctx.db, actor, INVENTORY_MANAGE);
  const res = await ctx.db.execute("UPDATE supplier_order SET status = ?, purchase_id = ?, updated_at = ? WHERE id = ? AND status = 'open'", [status, purchaseId ?? null, isoNow(ctx.clock), id]);
  assert(res.changes === 1, "not_found");
}

/** The WhatsApp message for an order: one line per product, in the shop's language. */
export function orderMessage(o: { lines: OrderLine[] }, lang: "ar" | "fr", words: { hello: string; intro: string; thanks: string; kg: string; shop: string; supplier: string }): string {
  const qty = (l: OrderLine) => (l.weighed ? `${(l.qty / 1000).toLocaleString(lang === "ar" ? "ar-DZ" : "fr-DZ", { maximumFractionDigits: 1, numberingSystem: "latn" })} ${words.kg}` : `${l.qty}`);
  const lines = o.lines.map((l) => `- ${qty(l)} × ${(lang === "ar" ? l.name_ar : l.name_fr) || l.name_fr || l.name_ar}`);
  return [`${words.hello} ${words.supplier},`.trim(), words.intro, "", ...lines, "", words.thanks, words.shop].join("\n");
}

// ---- Bakery: what to bake -------------------------------------------------------

export interface ProductionPlanRow {
  item_id: string;
  name_ar: string;
  name_fr: string;
  /** Average sold on the same weekday over the last `weeks` weeks. */
  usual: number;
  /** Already ordered for that day (pre-orders). */
  ordered: number;
  /** usual + ordered, rounded up. */
  plan: number;
}

/** What to bake on `day`: the usual sales of that weekday plus the pre-orders for it. */
export async function productionPlan(ctx: PosContext, day: string, weeks = 4): Promise<ProductionPlanRow[]> {
  const [y, m, d] = day.split("-").map(Number);
  const days = Array.from({ length: weeks }, (_, i) => localDate(new Date(y!, m! - 1, d! - 7 * (i + 1))));
  const usual = await ctx.db.select<{ item_id: string; name_ar: string; name_fr: string; qty: number }>(
    `SELECT i.id AS item_id, i.name_ar, i.name_fr, SUM(l.qty) AS qty
     FROM sale_line l JOIN sale s ON s.id = l.sale_id JOIN item i ON i.id = l.item_id
     WHERE s.business_date IN (${days.map(() => "?").join(",")}) AND s.status <> 'voided' AND i.kind = 'product' AND i.deleted_at IS NULL
     GROUP BY i.id`,
    days,
  );
  const hasPreorders = await one(ctx.db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'preorder_line'");
  const ordered = hasPreorders
    ? await ctx.db.select<{ item_id: string; name_ar: string; name_fr: string; qty: number }>(
      `SELECT i.id AS item_id, i.name_ar, i.name_fr, SUM(pl.qty) AS qty FROM preorder_line pl
       JOIN preorder p ON p.id = pl.preorder_id JOIN item i ON i.id = pl.item_id
       WHERE p.pickup_on = ? AND p.status IN ('open','ready') GROUP BY i.id`, [day])
    : [];
  const map = new Map<string, ProductionPlanRow>();
  for (const u of usual) map.set(u.item_id, { item_id: u.item_id, name_ar: u.name_ar, name_fr: u.name_fr, usual: Math.round((u.qty / weeks) * 10) / 10, ordered: 0, plan: 0 });
  for (const o of ordered) {
    const r = map.get(o.item_id) ?? { item_id: o.item_id, name_ar: o.name_ar, name_fr: o.name_fr, usual: 0, ordered: 0, plan: 0 };
    r.ordered += o.qty;
    map.set(o.item_id, r);
  }
  for (const r of map.values()) r.plan = Math.ceil(r.usual + r.ordered);
  return [...map.values()].filter((r) => r.plan > 0).sort((a, b) => b.plan - a.plan);
}
