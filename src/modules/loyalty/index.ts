/**
 * Loyalty: points on the customer's phone number, spent as a discount.
 *
 * Two ways to earn, chosen per shop:
 * - "amount": 1 point per N dinars spent (grocery, clothing, cosmetics…)
 * - "visit":  a stamp card, so many points per visit over a minimum ticket
 *             (barber: 10th cut free; café: 10th coffee free)
 * Points are spent in blocks (e.g. 100 points = 100 DA) at the till; the
 * discount is worked out inside the sale from the ledger, never trusted from
 * the screen. Refunds take back the points they earned, voids undo everything.
 *
 * The ledger is append-only like every other balance here: points = SUM.
 * customer_profile holds the birthday and whether the customer agreed to
 * receive offers (used by promotions and campaigns).
 */
import type { PosContext } from "../../core/context";
import type { Db } from "../../core/db/types";
import { one, scalar } from "../../core/db/types";
import type { AdjustContext, ModuleManifest, SaleAdjustment, SaleHookContext } from "../../core/modules";
import { requirePermission, type Actor } from "../../core/permissions";
import type { BusinessType } from "../../core/presets";
import { audit } from "../../core/audit";
import { assert, assertInt, isoNow, newId } from "../../core/util";

export const LOYALTY_KEY = "loyalty";
export const LOYALTY_MANAGE = "loyalty.manage";

const SCHEMA = /* sql */ `
CREATE TABLE loyalty_ledger (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customer(id),
  sale_id TEXT REFERENCES sale(id),
  kind TEXT NOT NULL CHECK (kind IN ('earn','redeem','refund','void','adjust','bonus')),
  points INTEGER NOT NULL CHECK (points <> 0),
  note TEXT NOT NULL DEFAULT '',
  staff_id TEXT REFERENCES staff(id),
  created_at TEXT NOT NULL
);
CREATE INDEX loyalty_ledger_customer ON loyalty_ledger(customer_id);
CREATE INDEX loyalty_ledger_sale ON loyalty_ledger(sale_id);
CREATE TRIGGER loyalty_ledger_append_only_u BEFORE UPDATE ON loyalty_ledger BEGIN SELECT RAISE(ABORT, 'ledger entries are append-only'); END;
CREATE TRIGGER loyalty_ledger_append_only_d BEFORE DELETE ON loyalty_ledger BEGIN SELECT RAISE(ABORT, 'ledger entries are append-only'); END;

CREATE TABLE customer_profile (
  customer_id TEXT PRIMARY KEY REFERENCES customer(id),
  -- MM-DD (or YYYY-MM-DD when the year is known)
  birthday TEXT CHECK (birthday IS NULL OR birthday GLOB '[0-1][0-9]-[0-3][0-9]' OR birthday GLOB '[1-2][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  marketing_ok INTEGER NOT NULL DEFAULT 1 CHECK (marketing_ok IN (0,1)),
  updated_at TEXT NOT NULL
);
`;

export interface LoyaltyConfig {
  mode: "amount" | "visit";
  /** amount mode: 1 point per this many dinars. */
  perDinars: number;
  /** visit mode: points per visit, and the smallest ticket that counts. */
  perVisit: number;
  minTicket: number;
  /** Points are spent in blocks: `redeemPoints` points = `redeemValue` DA off. */
  redeemPoints: number;
  redeemValue: number;
}

/** A starting point per business; the owner changes it in Settings. */
export function defaultLoyalty(type: BusinessType | string | undefined): LoyaltyConfig {
  switch (type) {
    case "barbershop": return { mode: "visit", perDinars: 100, perVisit: 1, minTicket: 300, redeemPoints: 10, redeemValue: 400 };
    case "cafe": case "icecream": return { mode: "visit", perDinars: 100, perVisit: 1, minTicket: 100, redeemPoints: 10, redeemValue: 150 };
    case "restaurant": return { mode: "amount", perDinars: 100, perVisit: 1, minTicket: 0, redeemPoints: 100, redeemValue: 300 };
    case "bakery": return { mode: "visit", perDinars: 100, perVisit: 1, minTicket: 200, redeemPoints: 10, redeemValue: 200 };
    case "hardware": case "autoparts": case "phone": return { mode: "amount", perDinars: 500, perVisit: 1, minTicket: 0, redeemPoints: 100, redeemValue: 500 };
    case "clothing": case "cosmetics": return { mode: "amount", perDinars: 100, perVisit: 1, minTicket: 0, redeemPoints: 100, redeemValue: 200 };
    default: return { mode: "amount", perDinars: 100, perVisit: 1, minTicket: 0, redeemPoints: 100, redeemValue: 100 };
  }
}

export async function loyaltyConfig(db: Db): Promise<LoyaltyConfig> {
  const row = await one<{ config_json: string }>(db, "SELECT config_json FROM module_setting WHERE module_key = ?", [LOYALTY_KEY]);
  const saved = row ? (JSON.parse(row.config_json || "{}") as Partial<LoyaltyConfig>) : {};
  const type = (await one<{ business_type: string }>(db, "SELECT business_type FROM shop LIMIT 1"))?.business_type;
  return { ...defaultLoyalty(type), ...saved };
}

export async function setLoyaltyConfig(ctx: PosContext, actor: Actor, cfg: LoyaltyConfig): Promise<void> {
  await requirePermission(ctx.db, actor, LOYALTY_MANAGE);
  for (const n of [cfg.perDinars, cfg.perVisit, cfg.minTicket, cfg.redeemPoints, cfg.redeemValue]) assertInt(n);
  assert(cfg.perDinars > 0 && cfg.perVisit > 0 && cfg.minTicket >= 0 && cfg.redeemPoints > 0 && cfg.redeemValue > 0, "invalid_amount");
  const now = isoNow(ctx.clock);
  await ctx.db.execute(
    `INSERT INTO module_setting (module_key, enabled, config_json, updated_at) VALUES (?, 0, ?, ?)
     ON CONFLICT(module_key) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`,
    [LOYALTY_KEY, JSON.stringify(cfg), now],
  );
}

/** Points a ticket earns. */
export function pointsFor(cfg: LoyaltyConfig, total: number): number {
  if (total <= 0) return 0;
  return cfg.mode === "visit" ? (total >= cfg.minTicket ? cfg.perVisit : 0) : Math.floor(total / cfg.perDinars);
}

/** The largest number of points (whole blocks) a customer can spend on a ticket of `due` dinars. */
export function redeemable(cfg: LoyaltyConfig, balance: number, due: number): { points: number; value: number } {
  const blocks = Math.min(Math.floor(balance / cfg.redeemPoints), Math.floor(due / cfg.redeemValue));
  return blocks > 0 ? { points: blocks * cfg.redeemPoints, value: blocks * cfg.redeemValue } : { points: 0, value: 0 };
}

export function pointsBalance(db: Db, customerId: string): Promise<number> {
  return scalar<number>(db, "SELECT COALESCE(SUM(points), 0) FROM loyalty_ledger WHERE customer_id = ?", [customerId]);
}

async function insert(tx: Db, e: { customerId: string; saleId?: string | null; kind: string; points: number; note?: string; staffId?: string | null; now: string }) {
  if (!e.points) return;
  await tx.execute(
    "INSERT INTO loyalty_ledger (id, customer_id, sale_id, kind, points, note, staff_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [newId(), e.customerId, e.saleId ?? null, e.kind, e.points, e.note ?? "", e.staffId ?? null, e.now],
  );
}

export const LOYALTY_LABEL = "Points fidélité | نقاط الولاء";

async function adjustments({ tx, input }: AdjustContext): Promise<SaleAdjustment[]> {
  const points = input.redeemPoints ?? 0;
  if (!points) return [];
  assertInt(points);
  assert(input.customerId, "customer_required_for_points");
  const cfg = await loyaltyConfig(tx);
  assert(points > 0 && points % cfg.redeemPoints === 0, "invalid_points");
  const balance = await pointsBalance(tx, input.customerId);
  assert(points <= balance, "not_enough_points", undefined, { balance });
  return [{ source: "loyalty", ref: String(points), label: LOYALTY_LABEL, amount: (points / cfg.redeemPoints) * cfg.redeemValue }];
}

async function afterSaleSaved({ tx, saleId, now, input }: SaleHookContext): Promise<void> {
  const customerId = input?.customerId;
  if (!customerId) return;
  const sale = (await one<{ total: number; cashier_id: string }>(tx, "SELECT total, cashier_id FROM sale WHERE id = ?", [saleId]))!;
  const spent = await one<{ ref: string; amount: number }>(tx, "SELECT ref, amount FROM sale_discount WHERE sale_id = ? AND source = 'loyalty'", [saleId]);
  if (spent) {
    // Only what was really taken off counts (the ticket may have been smaller than the points).
    const cfg = await loyaltyConfig(tx);
    const used = Math.ceil(spent.amount / cfg.redeemValue) * cfg.redeemPoints;
    await insert(tx, { customerId, saleId, kind: "redeem", points: -Math.min(used, Number(spent.ref)), staffId: sale.cashier_id, now });
  }
  await insert(tx, { customerId, saleId, kind: "earn", points: pointsFor(await loyaltyConfig(tx), sale.total), staffId: sale.cashier_id, now });
}

/** A refund takes back the points its share of the ticket earned; a full refund also gives back points spent. */
async function afterRefundSaved({ tx, saleId, originalSaleId, now }: SaleHookContext & { originalSaleId: string }): Promise<void> {
  const orig = await one<{ total: number; customer_id: string | null; status: string }>(tx, "SELECT total, customer_id, status FROM sale WHERE id = ?", [originalSaleId]);
  if (!orig?.customer_id) return;
  const refund = (await one<{ total: number }>(tx, "SELECT total FROM sale WHERE id = ?", [saleId]))!;
  const entries = await tx.select<{ kind: string; points: number }>("SELECT kind, points FROM loyalty_ledger WHERE sale_id = ?", [originalSaleId]);
  const earned = entries.filter((e) => e.kind === "earn").reduce((n, e) => n + e.points, 0);
  const redeemed = entries.filter((e) => e.kind === "redeem").reduce((n, e) => n + e.points, 0);
  const takenBack = -(await scalar<number>(tx,
    "SELECT COALESCE(SUM(points), 0) FROM loyalty_ledger WHERE kind = 'refund' AND sale_id IN (SELECT id FROM sale WHERE refund_of_id = ?) AND points < 0", [originalSaleId]));
  let points = orig.status === "refunded" ? -(earned - takenBack) : -Math.min(earned - takenBack, Math.round((earned * -refund.total) / Math.max(1, orig.total)));
  if (orig.status === "refunded") points -= redeemed; // points spent come back
  await insert(tx, { customerId: orig.customer_id, saleId, kind: "refund", points, now });
}

async function afterSaleVoided({ tx, saleId, staffId, now }: SaleHookContext & { staffId: string }): Promise<void> {
  const rows = await tx.select<{ customer_id: string; points: number }>("SELECT customer_id, SUM(points) AS points FROM loyalty_ledger WHERE sale_id = ? GROUP BY customer_id", [saleId]);
  for (const r of rows) await insert(tx, { customerId: r.customer_id, saleId, kind: "void", points: -r.points, staffId, now });
}

export const loyaltyModule: ModuleManifest = {
  key: LOYALTY_KEY,
  migrations: [
    { id: "loyalty/0001", sql: SCHEMA },
    // Shops set up before this module existed get it switched on.
    { id: "loyalty/0002", sql: `INSERT OR IGNORE INTO module_setting (module_key, enabled, config_json, updated_at)
SELECT 'loyalty', 1, '{}', strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE EXISTS (SELECT 1 FROM shop);` },
  ],
  permissions: [{ action: LOYALTY_MANAGE, roles: ["manager"] }],
  checkout: { adjustments, afterSaleSaved, afterRefundSaved, afterSaleVoided },
};

// ---- Reading and changing ------------------------------------------------------

/** Points of every customer who has some, keyed by customer id. */
export async function pointsMap(db: Db): Promise<Map<string, number>> {
  const rows = await db.select<{ customer_id: string; points: number }>("SELECT customer_id, SUM(points) AS points FROM loyalty_ledger GROUP BY customer_id HAVING SUM(points) <> 0");
  return new Map(rows.map((r) => [r.customer_id, r.points]));
}

export interface PointsEntry { id: string; kind: string; points: number; note: string; sale_number: string | null; created_at: string }

export function pointsHistory(db: Db, customerId: string): Promise<PointsEntry[]> {
  return db.select<PointsEntry>(
    `SELECT l.id, l.kind, l.points, l.note, s.number AS sale_number, l.created_at FROM loyalty_ledger l LEFT JOIN sale s ON s.id = l.sale_id
     WHERE l.customer_id = ? ORDER BY l.created_at DESC, l.rowid DESC LIMIT 200`, [customerId]);
}

/** Points the sale earned (for the receipt and the thank-you message). */
export async function salePoints(db: Db, saleId: string): Promise<number> {
  return scalar<number>(db, "SELECT COALESCE(SUM(points), 0) FROM loyalty_ledger WHERE sale_id = ? AND kind = 'earn'", [saleId]);
}

/** Gift or correction of points (owner, manager). A bonus (birthday, campaign) is positive. */
export async function adjustPoints(ctx: PosContext, actor: Actor, input: { customerId: string; points: number; note: string; bonus?: boolean }): Promise<void> {
  await requirePermission(ctx.db, actor, LOYALTY_MANAGE);
  assertInt(input.points);
  assert(input.points !== 0, "invalid_amount");
  assert(input.note.trim(), "reason_required");
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    if (input.points < 0) assert((await pointsBalance(tx, input.customerId)) + input.points >= 0, "not_enough_points");
    await insert(tx, { customerId: input.customerId, kind: input.bonus ? "bonus" : "adjust", points: input.points, note: input.note.trim(), staffId: actor.id, now });
    await audit(tx, { staffId: actor.id, action: "loyalty.adjust", entity: "customer", entityId: input.customerId, after: { points: input.points, note: input.note }, now });
  });
}

export interface CustomerProfile { birthday: string | null; marketing_ok: number }

export async function getProfile(db: Db, customerId: string): Promise<CustomerProfile> {
  return (await one<CustomerProfile>(db, "SELECT birthday, marketing_ok FROM customer_profile WHERE customer_id = ?", [customerId])) ?? { birthday: null, marketing_ok: 1 };
}

export async function saveProfile(ctx: PosContext, customerId: string, p: { birthday: string | null; marketingOk: boolean }): Promise<void> {
  const birthday = p.birthday?.trim() || null;
  assert(!birthday || /^(\d{4}-)?\d{2}-\d{2}$/.test(birthday), "invalid_date");
  await ctx.db.execute(
    `INSERT INTO customer_profile (customer_id, birthday, marketing_ok, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(customer_id) DO UPDATE SET birthday = excluded.birthday, marketing_ok = excluded.marketing_ok, updated_at = excluded.updated_at`,
    [customerId, birthday, p.marketingOk ? 1 : 0, isoNow(ctx.clock)],
  );
}

/** MM-DD of a stored birthday. */
export const birthdayMonthDay = (b: string | null) => (b ? b.slice(-5) : null);
