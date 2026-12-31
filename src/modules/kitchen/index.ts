/**
 * Kitchen tickets (restaurant, fast food, cafe).
 *
 * The checkout sends the dishes of an order to the kitchen: a numbered ticket
 * is printed (on the kitchen printer when there is one) and the order appears
 * on the kitchen screen, where it moves new → preparing → ready → served.
 * Only items of the categories marked "kitchen" are sent (drinks usually are
 * not). Lines are snapshots with their options, so the cook reads exactly what
 * was ordered. Order numbers restart every day, to be called out at the counter.
 */
import type { PosContext } from "../../core/context";
import { one, scalar, type Db } from "../../core/db/types";
import type { ModuleManifest } from "../../core/modules";
import { requirePermission, type Actor } from "../../core/permissions";
import { assert, assertInt, isoNow, localDate, newId } from "../../core/util";

export const KITCHEN_KEY = "kitchen";
export const KITCHEN_USE = "kitchen.use";

const SCHEMA = /* sql */ `
CREATE TABLE kitchen_category (
  category_id TEXT PRIMARY KEY REFERENCES category(id)
);

CREATE TABLE kitchen_order (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL CHECK (number > 0),
  business_date TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','preparing','ready','served','cancelled')),
  staff_id TEXT NOT NULL REFERENCES staff(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  ready_at TEXT,
  UNIQUE (business_date, number)
);
CREATE INDEX kitchen_order_status ON kitchen_order(status, created_at);

CREATE TABLE kitchen_line (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES kitchen_order(id),
  item_id TEXT REFERENCES item(id),
  name_fr TEXT NOT NULL,
  name_ar TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  options_fr TEXT NOT NULL DEFAULT '',
  options_ar TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL
);
CREATE INDEX kitchen_line_order ON kitchen_line(order_id, position);
`;

export const kitchenModule: ModuleManifest = {
  key: KITCHEN_KEY,
  migrations: [{ id: "kitchen/0001", sql: SCHEMA }],
  permissions: [{ action: KITCHEN_USE, roles: ["manager", "cashier", "staff"] }],
};

export type KitchenStatus = "new" | "preparing" | "ready" | "served" | "cancelled";
export const KITCHEN_FLOW: KitchenStatus[] = ["new", "preparing", "ready", "served"];

// ---- Which categories go to the kitchen -------------------------------------

export async function kitchenCategories(db: Db): Promise<Set<string>> {
  const rows = await db.select<{ category_id: string }>("SELECT category_id FROM kitchen_category");
  return new Set(rows.map((r) => r.category_id));
}

/** Items that are sent to the kitchen (their category is marked). */
export async function kitchenItems(db: Db): Promise<Set<string>> {
  const rows = await db.select<{ id: string }>("SELECT i.id FROM item i JOIN kitchen_category k ON k.category_id = i.category_id");
  return new Set(rows.map((r) => r.id));
}

export async function setKitchenCategories(ctx: PosContext, actor: Actor, categoryIds: string[]): Promise<void> {
  await requirePermission(ctx.db, actor, "catalog.manage");
  await ctx.db.transaction(async (tx) => {
    await tx.execute("DELETE FROM kitchen_category");
    for (const id of new Set(categoryIds)) {
      assert(await one(tx, "SELECT id FROM category WHERE id = ?", [id]), "not_found");
      await tx.execute("INSERT INTO kitchen_category (category_id) VALUES (?)", [id]);
    }
  });
}

// ---- Orders -----------------------------------------------------------------

export interface KitchenLineInput {
  itemId: string | null;
  name_fr: string;
  name_ar: string;
  qty: number;
  options_fr?: string;
  options_ar?: string;
}

const MAX_LINES = 100;

/** Sends dishes to the kitchen. Returns the order and its number of the day. */
export async function sendToKitchen(ctx: PosContext, actor: Actor, input: { label?: string; note?: string; lines: KitchenLineInput[] }): Promise<{ id: string; number: number }> {
  await requirePermission(ctx.db, actor, KITCHEN_USE);
  assert(input.lines.length > 0, "empty_cart");
  assert(input.lines.length <= MAX_LINES, "too_many_lines");
  for (const l of input.lines) {
    assertInt(l.qty, "invalid_qty");
    assert(l.qty > 0, "invalid_qty");
    assert(l.name_fr.trim() || l.name_ar.trim(), "name_required");
  }
  const now = ctx.clock.now();
  const iso = now.toISOString();
  const day = localDate(now);
  const id = newId();
  return ctx.db.transaction(async (tx) => {
    const number = (await scalar<number>(tx, "SELECT COALESCE(MAX(number), 0) + 1 FROM kitchen_order WHERE business_date = ?", [day]))!;
    await tx.execute(
      "INSERT INTO kitchen_order (id, number, business_date, label, note, staff_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [id, number, day, input.label?.trim() ?? "", input.note?.trim() ?? "", actor.id, iso, iso],
    );
    let pos = 0;
    for (const l of input.lines) {
      await tx.execute(
        "INSERT INTO kitchen_line (id, order_id, item_id, name_fr, name_ar, qty, options_fr, options_ar, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [newId(), id, l.itemId, l.name_fr.trim(), l.name_ar.trim(), l.qty, l.options_fr?.trim() ?? "", l.options_ar?.trim() ?? "", pos++],
      );
    }
    return { id, number };
  });
}

export interface KitchenLine { id: string; name_fr: string; name_ar: string; qty: number; options_fr: string; options_ar: string }

export interface KitchenOrder {
  id: string;
  number: number;
  label: string;
  note: string;
  status: KitchenStatus;
  staff_name: string;
  created_at: string;
  ready_at: string | null;
  lines: KitchenLine[];
}

async function withLines(db: Db, orders: Omit<KitchenOrder, "lines">[]): Promise<KitchenOrder[]> {
  if (!orders.length) return [];
  const lines = await db.select<KitchenLine & { order_id: string }>(
    `SELECT id, order_id, name_fr, name_ar, qty, options_fr, options_ar FROM kitchen_line WHERE order_id IN (${orders.map(() => "?").join(",")}) ORDER BY position`,
    orders.map((o) => o.id),
  );
  const by = new Map<string, KitchenLine[]>();
  for (const l of lines) by.set(l.order_id, [...(by.get(l.order_id) ?? []), l]);
  return orders.map((o) => ({ ...o, lines: by.get(o.id) ?? [] }));
}

const SELECT = `SELECT o.id, o.number, o.label, o.note, o.status, s.name AS staff_name, o.created_at, o.ready_at
  FROM kitchen_order o JOIN staff s ON s.id = o.staff_id`;

/** Orders still in the kitchen (new, preparing, ready), the oldest first. */
export async function activeKitchenOrders(ctx: PosContext): Promise<KitchenOrder[]> {
  // Orders nobody marked served go away after a day, or they would fill the screen and hide the new ones.
  const rows = await ctx.db.select<Omit<KitchenOrder, "lines">>(
    `${SELECT} WHERE o.status IN ('new','preparing','ready') AND o.created_at >= ? ORDER BY o.created_at LIMIT 200`,
    [new Date(ctx.clock.now().getTime() - 24 * 3600_000).toISOString()],
  );
  return withLines(ctx.db, rows);
}

/** Today's served and cancelled orders, the latest first (to bring one back by mistake). */
export async function doneKitchenOrders(ctx: PosContext, limit = 30): Promise<KitchenOrder[]> {
  const rows = await ctx.db.select<Omit<KitchenOrder, "lines">>(
    `${SELECT} WHERE o.status IN ('served','cancelled') AND o.business_date = ? ORDER BY o.updated_at DESC LIMIT ?`,
    [localDate(ctx.clock.now()), limit],
  );
  return withLines(ctx.db, rows);
}

export async function getKitchenOrder(ctx: PosContext, id: string): Promise<KitchenOrder | undefined> {
  const row = await one<Omit<KitchenOrder, "lines">>(ctx.db, `${SELECT} WHERE o.id = ?`, [id]);
  return row ? (await withLines(ctx.db, [row]))[0] : undefined;
}

export async function setKitchenStatus(ctx: PosContext, actor: Actor, id: string, status: KitchenStatus): Promise<void> {
  await requirePermission(ctx.db, actor, KITCHEN_USE);
  assert(["new", "preparing", "ready", "served", "cancelled"].includes(status), "invalid_status");
  const now = isoNow(ctx.clock);
  const o = await one<{ status: string }>(ctx.db, "SELECT status FROM kitchen_order WHERE id = ?", [id]);
  assert(o, "not_found");
  await ctx.db.execute(
    "UPDATE kitchen_order SET status = ?, updated_at = ?, ready_at = CASE WHEN ? = 'ready' THEN ? ELSE ready_at END WHERE id = ?",
    [status, now, status, now, id],
  );
}

/** The next stage of an order (served stays served). */
export function nextStatus(s: KitchenStatus): KitchenStatus {
  const i = KITCHEN_FLOW.indexOf(s);
  return i < 0 || i === KITCHEN_FLOW.length - 1 ? s : KITCHEN_FLOW[i + 1]!;
}
