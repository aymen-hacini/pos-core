/**
 * Profit view: what was earned on each product and each day, from the price
 * sold (after every discount) minus what the goods cost the shop.
 *
 * Cost comes from sale_line_cost, written at the moment of the sale from the
 * item's purchase cost (deliveries and restocks keep that cost up to date).
 * Sales made before costs were recorded fall back to today's cost and are
 * counted as estimates; lines with no cost at all are left out of the margin
 * and reported, so the owner knows which costs to enter.
 *
 * Discounts are shared out: a promotion for a line goes to that line, the
 * rest of the ticket's discount (cashier's discount, coupon, points) is
 * spread over the lines in proportion to their amount. Rounding is ignored.
 */
import type { Db } from "./db/types";
import { one } from "./db/types";

const COUNTED = "s.status <> 'voided'";

/** Per line: net revenue, cost (or NULL) and whether the cost is an estimate. */
const LINES = /* sql */ `
SELECT l.id, l.item_id, l.name_snapshot, l.qty, s.business_date AS day,
  l.line_total
    - COALESCE((SELECT SUM(d.amount) FROM sale_discount d WHERE d.line_id = l.id), 0)
    - CASE WHEN s.subtotal = 0 THEN 0 ELSE
        (s.discount - COALESCE((SELECT SUM(d.amount) FROM sale_discount d WHERE d.sale_id = s.id AND d.line_id IS NOT NULL), 0))
        * 1.0 * l.line_total / s.subtotal END AS revenue,
  COALESCE(c.cost,
    CASE WHEN i.cost IS NULL THEN NULL
         WHEN w.grams IS NOT NULL THEN ROUND(i.cost * w.grams / 1000.0)
         ELSE i.cost * l.qty END) AS cost,
  CASE WHEN c.cost IS NULL AND i.cost IS NOT NULL THEN 1 ELSE 0 END AS estimated
FROM sale_line l
JOIN sale s ON s.id = l.sale_id
LEFT JOIN sale_line_cost c ON c.line_id = l.id
LEFT JOIN item i ON i.id = l.item_id
LEFT JOIN sale_line_weight w ON w.line_id = l.id
WHERE s.business_date BETWEEN ? AND ? AND ${COUNTED}`;

export interface ProfitRow {
  key: string;
  label: string;
  qty: number;
  /** Sold, after discounts. */
  revenue: number;
  /** Cost of the lines that have one. */
  cost: number;
  /** revenue - cost, on lines that have a cost. */
  margin: number;
  /** Revenue of lines with no cost entered (not in the margin). */
  noCostRevenue: number;
  /** Some costs are today's cost, not the cost when sold (sales before costs were recorded). */
  estimated: boolean;
}

interface Agg { key: string; label: string; qty: number; revenue: number; cost: number; margin: number; no_cost: number; estimated: number }

const AGG = (group: string, label: string) => /* sql */ `
SELECT ${group} AS key, ${label} AS label, SUM(qty) AS qty,
  ROUND(SUM(revenue)) AS revenue,
  ROUND(SUM(COALESCE(cost, 0))) AS cost,
  ROUND(SUM(CASE WHEN cost IS NULL THEN 0 ELSE revenue - cost END)) AS margin,
  ROUND(SUM(CASE WHEN cost IS NULL THEN revenue ELSE 0 END)) AS no_cost,
  MAX(estimated) AS estimated
FROM (${LINES}) GROUP BY ${group}`;

const toRow = (r: Agg): ProfitRow => ({
  key: r.key ?? "", label: r.label ?? "", qty: r.qty, revenue: r.revenue, cost: r.cost, margin: r.margin, noCostRevenue: r.no_cost, estimated: r.estimated === 1,
});

/** Margin per day (business date), oldest first. */
export async function profitByDay(db: Db, from: string, to: string): Promise<ProfitRow[]> {
  const rows = await db.select<Agg>(`${AGG("day", "day")} ORDER BY day`, [from, to]);
  return rows.map(toRow);
}

/** Margin per product, best earner first. Weighed goods count lines, not grams. */
export async function profitByItem(db: Db, from: string, to: string): Promise<ProfitRow[]> {
  const rows = await db.select<Agg>(`${AGG("COALESCE(item_id, name_snapshot)", "MAX(name_snapshot)")} ORDER BY margin DESC, revenue DESC`, [from, to]);
  return rows.map(toRow);
}

export interface ProfitSummary extends Omit<ProfitRow, "key" | "label" | "qty"> {
  /** Margin as a percentage of the revenue that has a cost (null when none). */
  marginPct: number | null;
  /** Goods written off (broken, expired, stolen) or missing at a count, at cost. */
  losses: number;
  /** Products sold that have no cost entered. */
  itemsWithoutCost: number;
}

export async function profitSummary(db: Db, from: string, to: string): Promise<ProfitSummary> {
  const r = (await one<Agg>(db, `SELECT * FROM (${AGG("'all'", "''")})`, [from, to])) ?? { revenue: 0, cost: 0, margin: 0, no_cost: 0, estimated: 0 } as Agg;
  const noCost = await one<{ n: number }>(db, `SELECT COUNT(DISTINCT item_id) AS n FROM (${LINES}) WHERE cost IS NULL AND item_id IS NOT NULL`, [from, to]);
  const losses = await stockLosses(db, from, to);
  const withCost = (r.revenue ?? 0) - (r.no_cost ?? 0);
  return {
    revenue: r.revenue ?? 0, cost: r.cost ?? 0, margin: r.margin ?? 0, noCostRevenue: r.no_cost ?? 0, estimated: r.estimated === 1,
    marginPct: withCost > 0 ? Math.round(((r.margin ?? 0) / withCost) * 1000) / 10 : null,
    losses, itemsWithoutCost: noCost?.n ?? 0,
  };
}

/** Stock taken out by hand (adjustments, write-offs, counts that found less), at today's cost. */
export async function stockLosses(db: Db, from: string, to: string): Promise<number> {
  const exists = await one(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'stock_movement'");
  if (!exists) return 0;
  const r = await one<{ v: number | null }>(db,
    `SELECT ROUND(SUM(-m.qty_delta * i.cost / (CASE WHEN EXISTS (SELECT 1 FROM item_weight w WHERE w.item_id = i.id) THEN 1000.0 ELSE 1 END))) AS v
     FROM stock_movement m JOIN item i ON i.id = m.item_id
     WHERE m.kind IN ('adjust','count') AND m.qty_delta < 0 AND i.cost IS NOT NULL
       AND date(m.created_at, 'localtime') BETWEEN ? AND ?`,
    [from, to]);
  return r?.v ?? 0;
}
