/**
 * Pre-orders (bakery, pastry, butcher for Eid, any shop taking orders ahead).
 *
 * A customer orders for a day and time (a birthday cake, 50 mini-pizzas), often
 * with a deposit and an inscription. The order book lists them by pick-up day,
 * the production list adds up what to make for a day, and at pick-up the order
 * is loaded into the checkout where the deposit pays part of it.
 *
 * Deposits use the customer's account like repair deposits (core/deposits):
 * cash taken counts in the day's expected cash, and the checkout spends it.
 */
import { audit } from "../../core/audit";
import type { PosContext } from "../../core/context";
import { findOrCreateCustomer, returnDeposit, takeDeposit } from "../../core/deposits";
import { one, scalar, type Db } from "../../core/db/types";
import type { ModuleManifest } from "../../core/modules";
import { requirePermission, type Actor } from "../../core/permissions";
import { assert, assertInt, isoNow, newId } from "../../core/util";

export const PREORDERS_KEY = "preorders";
export const PREORDERS_MANAGE = "preorders.manage";

const SCHEMA = /* sql */ `
CREATE TABLE preorder (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  customer_id TEXT NOT NULL REFERENCES customer(id),
  pickup_on TEXT NOT NULL CHECK (pickup_on GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  pickup_time TEXT CHECK (pickup_time IS NULL OR pickup_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','ready','picked_up','cancelled')),
  note TEXT NOT NULL DEFAULT '',
  total INTEGER NOT NULL CHECK (total >= 0),
  deposit INTEGER NOT NULL DEFAULT 0 CHECK (deposit >= 0),
  sale_id TEXT REFERENCES sale(id),
  cancel_reason TEXT NOT NULL DEFAULT '',
  staff_id TEXT NOT NULL REFERENCES staff(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (status <> 'picked_up' OR sale_id IS NOT NULL)
);
CREATE INDEX preorder_pickup ON preorder(status, pickup_on, pickup_time);
CREATE INDEX preorder_customer ON preorder(customer_id);

CREATE TABLE preorder_line (
  id TEXT PRIMARY KEY,
  preorder_id TEXT NOT NULL REFERENCES preorder(id),
  item_id TEXT NOT NULL REFERENCES item(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  line_total INTEGER NOT NULL,
  position INTEGER NOT NULL
);
CREATE INDEX preorder_line_order ON preorder_line(preorder_id, position);
`;

/** The sale was a mistake: the order goes back to ready, so it can be charged again. */
async function afterSaleVoided({ tx, saleId, now }: { tx: Db; saleId: string; staffId: string; now: string }): Promise<void> {
  await tx.execute("UPDATE preorder SET status = 'ready', sale_id = NULL, updated_at = ? WHERE sale_id = ? AND status = 'picked_up'", [now, saleId]);
}

export const preordersModule: ModuleManifest = {
  key: PREORDERS_KEY,
  migrations: [{ id: "preorders/0001", sql: SCHEMA }],
  permissions: [{ action: PREORDERS_MANAGE, roles: ["manager", "cashier", "staff"] }],
  checkout: { afterSaleVoided },
};

export type PreorderStatus = "open" | "ready" | "picked_up" | "cancelled";

export interface PreorderLineInput { itemId: string; qty: number; unitPrice: number }

export interface NewPreorder {
  customerId?: string | null;
  customerName?: string;
  customerPhone?: string;
  pickupOn: string;
  pickupTime?: string | null;
  note?: string;
  lines: PreorderLineInput[];
  deposit?: number;
  depositMethod?: "cash" | "transfer";
}

const MAX_LINES = 50;
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

async function checkLines(tx: Db, lines: PreorderLineInput[]): Promise<number> {
  assert(lines.length > 0, "empty_cart");
  assert(lines.length <= MAX_LINES, "too_many_lines");
  let total = 0;
  for (const l of lines) {
    assertInt(l.qty, "invalid_qty"); assert(l.qty > 0, "invalid_qty");
    assertInt(l.unitPrice); assert(l.unitPrice >= 0, "invalid_amount");
    assert(await one(tx, "SELECT id FROM item WHERE id = ? AND deleted_at IS NULL", [l.itemId]), "item_unavailable");
    total += l.qty * l.unitPrice;
  }
  return total;
}

async function writeLines(tx: Db, id: string, lines: PreorderLineInput[]) {
  await tx.execute("DELETE FROM preorder_line WHERE preorder_id = ?", [id]);
  let pos = 0;
  for (const l of lines) {
    await tx.execute(
      "INSERT INTO preorder_line (id, preorder_id, item_id, qty, unit_price, line_total, position) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [newId(), id, l.itemId, l.qty, l.unitPrice, l.qty * l.unitPrice, pos++],
    );
  }
}

/** Takes an order; a deposit goes on the customer's account (a shift must be open for it). */
export async function createPreorder(ctx: PosContext, actor: Actor, input: NewPreorder): Promise<{ id: string; number: number }> {
  await requirePermission(ctx.db, actor, PREORDERS_MANAGE);
  assert(isDay(input.pickupOn), "invalid_date");
  if (input.pickupTime) assert(isTime(input.pickupTime), "invalid_time");
  const deposit = input.deposit ?? 0;
  assertInt(deposit); assert(deposit >= 0, "invalid_amount");
  const now = isoNow(ctx.clock);
  const id = newId();
  return ctx.db.transaction(async (tx) => {
    const total = await checkLines(tx, input.lines);
    assert(deposit <= total, "deposit_too_high");
    let customerId = input.customerId ?? null;
    if (customerId) assert(await one(tx, "SELECT id FROM customer WHERE id = ? AND deleted_at IS NULL", [customerId]), "customer_not_found");
    else customerId = await findOrCreateCustomer(tx, input.customerName ?? "", input.customerPhone ?? "", now);
    const number = (await scalar<number>(tx, "SELECT COALESCE(MAX(number), 0) + 1 FROM preorder"))!;
    await tx.execute(
      `INSERT INTO preorder (id, number, customer_id, pickup_on, pickup_time, note, total, deposit, staff_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, number, customerId, input.pickupOn, input.pickupTime || null, input.note?.trim().slice(0, 300) ?? "", total, deposit, actor.id, now, now],
    );
    await writeLines(tx, id, input.lines);
    if (deposit > 0) {
      await takeDeposit({ ...ctx, db: tx }, { customerId, amount: deposit, method: input.depositMethod ?? "cash", note: `commande #${number}`, staffId: actor.id, now });
    }
    return { id, number };
  });
}

async function requireOpen(tx: Db, id: string) {
  const p = await one<{ status: PreorderStatus; customer_id: string; deposit: number; number: number; total: number }>(
    tx, "SELECT status, customer_id, deposit, number, total FROM preorder WHERE id = ?", [id],
  );
  assert(p, "not_found");
  assert(p.status === "open" || p.status === "ready", "preorder_closed");
  return p;
}

/** Changes the items, the pick-up time or the inscription of an order not yet picked up. */
export async function updatePreorder(ctx: PosContext, actor: Actor, id: string, input: { pickupOn?: string; pickupTime?: string | null; note?: string; lines?: PreorderLineInput[] }): Promise<void> {
  await requirePermission(ctx.db, actor, PREORDERS_MANAGE);
  if (input.pickupOn !== undefined) assert(isDay(input.pickupOn), "invalid_date");
  if (input.pickupTime) assert(isTime(input.pickupTime), "invalid_time");
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const p = await requireOpen(tx, id);
    let total = p.total;
    if (input.lines) {
      total = await checkLines(tx, input.lines);
      await writeLines(tx, id, input.lines);
    }
    await tx.execute(
      `UPDATE preorder SET pickup_on = COALESCE(?, pickup_on), pickup_time = CASE WHEN ? THEN ? ELSE pickup_time END,
       note = COALESCE(?, note), total = ?, updated_at = ? WHERE id = ?`,
      [input.pickupOn ?? null, input.pickupTime !== undefined ? 1 : 0, input.pickupTime || null, input.note?.trim().slice(0, 300) ?? null, total, now, id],
    );
    await audit(tx, { staffId: actor.id, action: "preorder.update", entity: "preorder", entityId: id, before: { total: p.total }, after: { total }, now });
  });
}

export async function setPreorderReady(ctx: PosContext, actor: Actor, id: string, ready: boolean): Promise<void> {
  await requirePermission(ctx.db, actor, PREORDERS_MANAGE);
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    await requireOpen(tx, id);
    await tx.execute("UPDATE preorder SET status = ?, updated_at = ? WHERE id = ?", [ready ? "ready" : "open", now, id]);
  });
}

/** Called after the checkout sold the order: the deposit was spent there with the 'credit' method. */
export async function markPreorderPickedUp(ctx: PosContext, actor: Actor, id: string, saleId: string): Promise<void> {
  await requirePermission(ctx.db, actor, PREORDERS_MANAGE);
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const p = await requireOpen(tx, id);
    const sale = await one<{ customer_id: string | null }>(tx, "SELECT customer_id FROM sale WHERE id = ?", [saleId]);
    assert(sale, "not_found");
    assert(sale.customer_id === p.customer_id, "preorder_customer_mismatch");
    await tx.execute("UPDATE preorder SET status = 'picked_up', sale_id = ?, updated_at = ? WHERE id = ?", [saleId, now, id]);
    await audit(tx, { staffId: actor.id, action: "preorder.pickup", entity: "preorder", entityId: id, after: { sale: saleId }, now });
  });
}

/** Cancels an order. The deposit can be given back in cash, or kept on the customer's account. */
export async function cancelPreorder(ctx: PosContext, actor: Actor, id: string, input: { reason: string; returnDeposit: boolean }): Promise<void> {
  await requirePermission(ctx.db, actor, PREORDERS_MANAGE);
  assert(input.reason.trim(), "reason_required");
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const p = await requireOpen(tx, id);
    await tx.execute("UPDATE preorder SET status = 'cancelled', cancel_reason = ?, updated_at = ? WHERE id = ?", [input.reason.trim(), now, id]);
    if (input.returnDeposit && p.deposit > 0) {
      await returnDeposit({ ...ctx, db: tx }, { customerId: p.customer_id, amount: p.deposit, note: `commande #${p.number}`, staffId: actor.id, now });
    }
    await audit(tx, { staffId: actor.id, action: "preorder.cancel", entity: "preorder", entityId: id, after: { reason: input.reason.trim(), returned: input.returnDeposit ? p.deposit : 0 }, now });
  });
}

// ---- Reading ----------------------------------------------------------------

export interface PreorderLine { id: string; item_id: string; name_fr: string; name_ar: string; kind: "product" | "service"; qty: number; unit_price: number; line_total: number }

export interface Preorder {
  id: string;
  number: number;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  pickup_on: string;
  pickup_time: string | null;
  status: PreorderStatus;
  note: string;
  total: number;
  deposit: number;
  sale_number: string | null;
  cancel_reason: string;
  staff_name: string;
  created_at: string;
  lines: PreorderLine[];
}

const SELECT = `SELECT p.id, p.number, p.customer_id, c.name AS customer_name, c.phone AS customer_phone, p.pickup_on, p.pickup_time,
  p.status, p.note, p.total, p.deposit, s.number AS sale_number, p.cancel_reason, st.name AS staff_name, p.created_at
  FROM preorder p JOIN customer c ON c.id = p.customer_id JOIN staff st ON st.id = p.staff_id LEFT JOIN sale s ON s.id = p.sale_id`;

async function withLines(db: Db, rows: Omit<Preorder, "lines">[]): Promise<Preorder[]> {
  if (!rows.length) return [];
  const lines = await db.select<PreorderLine & { preorder_id: string }>(
    `SELECT l.id, l.preorder_id, l.item_id, i.name_fr, i.name_ar, i.kind, l.qty, l.unit_price, l.line_total
     FROM preorder_line l JOIN item i ON i.id = l.item_id WHERE l.preorder_id IN (${rows.map(() => "?").join(",")}) ORDER BY l.position`,
    rows.map((r) => r.id),
  );
  const by = new Map<string, PreorderLine[]>();
  for (const l of lines) by.set(l.preorder_id, [...(by.get(l.preorder_id) ?? []), l]);
  return rows.map((r) => ({ ...r, lines: by.get(r.id) ?? [] }));
}

/**
 * Orders to pick up from a day on (open and ready), soonest first; or, with
 * `all`, every order matching the search, newest first.
 */
export async function listPreorders(ctx: PosContext, opts: { from?: string; to?: string; search?: string; all?: boolean } = {}): Promise<Preorder[]> {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (!opts.all) where.push("p.status IN ('open','ready')");
  if (opts.from) { where.push("p.pickup_on >= ?"); args.push(opts.from); }
  if (opts.to) { where.push("p.pickup_on <= ?"); args.push(opts.to); }
  const s = opts.search?.trim();
  if (s) {
    const n = Number(s.replace(/^#/, ""));
    where.push("(p.number = ? OR lower(c.name) LIKE ? OR c.phone LIKE ? OR lower(p.note) LIKE ?)");
    args.push(Number.isInteger(n) ? n : -1, `%${s.toLowerCase()}%`, `%${s.replace(/\s/g, "")}%`, `%${s.toLowerCase()}%`);
  }
  const order = opts.all ? "p.created_at DESC" : "p.pickup_on, COALESCE(p.pickup_time, '99:99'), p.number";
  const rows = await ctx.db.select<Omit<Preorder, "lines">>(`${SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ${order} LIMIT 300`, args);
  return withLines(ctx.db, rows);
}

export async function getPreorder(ctx: PosContext, id: string): Promise<Preorder | undefined> {
  const row = await one<Omit<Preorder, "lines">>(ctx.db, `${SELECT} WHERE p.id = ?`, [id]);
  return row ? (await withLines(ctx.db, [row]))[0] : undefined;
}

export interface ProductionRow { item_id: string; name_fr: string; name_ar: string; qty: number; orders: number }

/** What to make for a day: every item of the open orders added up. */
export function productionList(ctx: PosContext, day: string): Promise<ProductionRow[]> {
  return ctx.db.select<ProductionRow>(
    `SELECT l.item_id, i.name_fr, i.name_ar, SUM(l.qty) AS qty, COUNT(DISTINCT p.id) AS orders
     FROM preorder p JOIN preorder_line l ON l.preorder_id = p.id JOIN item i ON i.id = l.item_id
     WHERE p.pickup_on = ? AND p.status IN ('open','ready')
     GROUP BY l.item_id ORDER BY qty DESC, i.name_fr`,
    [day],
  );
}
