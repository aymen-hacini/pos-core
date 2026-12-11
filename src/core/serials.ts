/**
 * Serial numbers, IMEI and warranty. An item with a rule is sold one unit per
 * line, each with its serial; the warranty end date is worked out at the sale
 * and kept with it. A serial already sold (and not given back) can't be sold
 * again, which catches a mistyped or reused IMEI.
 */
import { audit } from "./audit";
import type { PosContext } from "./context";
import type { Db } from "./db/types";
import { one } from "./db/types";
import { ACTIONS, requirePermission, type Actor } from "./permissions";
import { assert, assertInt, isoNow, localDate } from "./util";

export interface SerialRule { item_id: string; warranty_months: number }

export interface LineSerial { serial: string; warranty_until: string | null }

export interface SerialLookup {
  serial: string;
  warranty_until: string | null;
  item_name: string;
  sale_id: string;
  sale_number: string;
  sale_date: string;
  customer_name: string | null;
  /** sold = with the customer; refunded = given back; voided = sale cancelled. */
  status: "sold" | "refunded" | "voided";
}

/** item id -> warranty months, for every item that asks for a serial (a model's variants included). */
export async function serialRules(ctx: PosContext): Promise<Map<string, number>> {
  const rows = await ctx.db.select<SerialRule>(
    `SELECT item_id, warranty_months FROM item_serial_rule
     UNION ALL SELECT v.item_id, r.warranty_months FROM item_variant v JOIN item_serial_rule r ON r.item_id = v.parent_id`,
  );
  return new Map(rows.map((r) => [r.item_id, r.warranty_months]));
}

export async function setSerialRule(ctx: PosContext, actor: Actor, itemId: string, rule: { on: boolean; warrantyMonths?: number }): Promise<void> {
  await requirePermission(ctx.db, actor, ACTIONS.catalogManage);
  const months = rule.warrantyMonths ?? 0;
  assertInt(months, "invalid_warranty");
  assert(months >= 0 && months <= 120, "invalid_warranty");
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const item = await one<{ kind: string }>(tx, "SELECT kind FROM item WHERE id = ? AND deleted_at IS NULL", [itemId]);
    assert(item, "not_found");
    if (!rule.on) {
      await tx.execute("DELETE FROM item_serial_rule WHERE item_id = ?", [itemId]);
    } else {
      assert(item.kind === "product", "serials_for_products");
      assert(!(await one(tx, "SELECT item_id FROM item_weight WHERE item_id = ?", [itemId])), "serials_not_for_weighed");
      await tx.execute(
        `INSERT INTO item_serial_rule (item_id, warranty_months, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(item_id) DO UPDATE SET warranty_months = excluded.warranty_months, updated_at = excluded.updated_at`,
        [itemId, months, now],
      );
    }
    await audit(tx, { staffId: actor.id, action: "item.serial_rule", entity: "item", entityId: itemId, after: rule, now });
  });
}

/** Trims and upper-cases a typed or scanned serial; spaces and dashes inside are dropped. */
export function normalizeSerial(raw: string): string {
  return raw.trim().replace(/[\s-]+/g, "").toUpperCase();
}

/** The warranty end date (YYYY-MM-DD) for a sale on this day, or null without warranty. */
export function warrantyUntil(saleDay: Date, months: number): string | null {
  if (months <= 0) return null;
  const d = new Date(saleDay.getFullYear(), saleDay.getMonth() + months, saleDay.getDate());
  // 31 Jan + 1 month rolls into March: keep the last day of the target month instead.
  if (d.getDate() !== saleDay.getDate()) d.setDate(0);
  return localDate(d);
}

/** True when a 15-digit IMEI passes its check digit. Other serials aren't checked. */
export function isValidImei(s: string): boolean {
  if (!/^\d{15}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    let n = Number(s[i]);
    if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return sum % 10 === 0;
}

/** Whether this serial is with a customer right now (sold, not voided, not refunded). */
export async function serialOut(db: Db, serial: string): Promise<boolean> {
  const row = await one<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM sale_line_serial s
     JOIN sale_line l ON l.id = s.line_id JOIN sale sa ON sa.id = l.sale_id
     WHERE s.serial = ? AND sa.kind = 'sale' AND sa.status <> 'voided'
       AND COALESCE((SELECT -SUM(r.qty) FROM sale_line r WHERE r.refund_of_line_id = l.id), 0) < l.qty`,
    [serial],
  );
  return (row?.n ?? 0) > 0;
}

export async function lineSerials(db: Db, lineIds: string[]): Promise<Map<string, LineSerial[]>> {
  const map = new Map<string, LineSerial[]>();
  if (!lineIds.length) return map;
  const rows = await db.select<{ line_id: string; serial: string; warranty_until: string | null }>(
    `SELECT line_id, serial, warranty_until FROM sale_line_serial WHERE line_id IN (${lineIds.map(() => "?").join(",")}) ORDER BY position`,
    lineIds,
  );
  for (const r of rows) map.set(r.line_id, [...(map.get(r.line_id) ?? []), { serial: r.serial, warranty_until: r.warranty_until }]);
  return map;
}

/** Finds who bought a serial and until when it is under warranty. Newest sale first. */
export async function findSerial(ctx: PosContext, raw: string): Promise<SerialLookup[]> {
  const serial = normalizeSerial(raw);
  if (serial.length < 3) return [];
  return ctx.db.select<SerialLookup>(
    `SELECT s.serial, s.warranty_until, l.name_snapshot AS item_name, sa.id AS sale_id, sa.number AS sale_number,
       sa.created_at AS sale_date, c.name AS customer_name,
       CASE WHEN sa.status = 'voided' THEN 'voided'
            WHEN COALESCE((SELECT -SUM(r.qty) FROM sale_line r WHERE r.refund_of_line_id = l.id), 0) >= l.qty THEN 'refunded'
            ELSE 'sold' END AS status
     FROM sale_line_serial s JOIN sale_line l ON l.id = s.line_id JOIN sale sa ON sa.id = l.sale_id
     LEFT JOIN customer c ON c.id = sa.customer_id
     WHERE s.serial LIKE ? AND sa.kind = 'sale'
     ORDER BY sa.created_at DESC LIMIT 20`,
    [`%${serial}%`],
  );
}
