/**
 * Services and staff module (barbershops, salons, repair shops).
 *
 * Adds: service duration, a required staff member on each service line,
 * commission rules, commissions computed and stored at sale time, and a staff
 * earnings report. It never changes how a sale is stored: commissions live in
 * their own table pointing at sale lines.
 */
import { audit } from "../../core/audit";
import type { PosContext } from "../../core/context";
import type { Db } from "../../core/db/types";
import { one } from "../../core/db/types";
import type { ModuleManifest } from "../../core/modules";
import { ACTIONS, requirePermission, type Actor } from "../../core/permissions";
import type { Scope } from "../../core/reports";
import { assert, assertInt, isoNow, newId } from "../../core/util";

export const SERVICES_KEY = "services";

const SCHEMA = /* sql */ `
CREATE TABLE service_detail (
  item_id TEXT PRIMARY KEY REFERENCES item(id),
  duration_min INTEGER NOT NULL DEFAULT 0 CHECK (duration_min >= 0)
);

-- staff_id NULL = every staff member; item_id and category_id both NULL = every item.
CREATE TABLE commission_rule (
  id TEXT PRIMARY KEY,
  staff_id TEXT REFERENCES staff(id),
  item_id TEXT REFERENCES item(id),
  category_id TEXT REFERENCES category(id),
  type TEXT NOT NULL CHECK (type IN ('percent','fixed')),
  value INTEGER NOT NULL CHECK (value >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  CHECK (item_id IS NULL OR category_id IS NULL),
  CHECK (type <> 'percent' OR value <= 100)
);
CREATE UNIQUE INDEX commission_rule_target ON commission_rule(COALESCE(staff_id,''), COALESCE(item_id,''), COALESCE(category_id,'')) WHERE deleted_at IS NULL;

CREATE TABLE sale_line_commission (
  id TEXT PRIMARY KEY,
  sale_line_id TEXT NOT NULL UNIQUE REFERENCES sale_line(id),
  staff_id TEXT NOT NULL REFERENCES staff(id),
  rule_id TEXT REFERENCES commission_rule(id),
  base INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX sale_line_commission_staff ON sale_line_commission(staff_id);

CREATE TRIGGER sale_line_commission_append_only_u BEFORE UPDATE ON sale_line_commission
BEGIN SELECT RAISE(ABORT, 'commissions are append-only'); END;
CREATE TRIGGER sale_line_commission_append_only_d BEFORE DELETE ON sale_line_commission
BEGIN SELECT RAISE(ABORT, 'commissions are append-only'); END;
`;

export interface CommissionRule {
  id: string;
  staff_id: string | null;
  item_id: string | null;
  category_id: string | null;
  type: "percent" | "fixed";
  value: number;
}

/**
 * Most specific rule wins. Score = target (item 2, category 1, any 0) * 2 + staff (1 or 0):
 * staff+item > any+item > staff+category > any+category > staff+any > any+any.
 */
export function pickRule(
  rules: CommissionRule[],
  line: { staffId: string; itemId: string | null; categoryId: string | null },
): CommissionRule | undefined {
  let best: CommissionRule | undefined;
  let bestScore = -1;
  for (const r of rules) {
    if (r.staff_id && r.staff_id !== line.staffId) continue;
    if (r.item_id && r.item_id !== line.itemId) continue;
    if (r.category_id && r.category_id !== line.categoryId) continue;
    const target = r.item_id ? 2 : r.category_id ? 1 : 0;
    const score = target * 2 + (r.staff_id ? 1 : 0);
    if (score > bestScore) { best = r; bestScore = score; }
  }
  return best;
}

export function commissionAmount(rule: CommissionRule, base: number, qty: number): number {
  return rule.type === "percent" ? Math.round((base * rule.value) / 100) : rule.value * qty;
}

async function afterSaleSaved({ tx, saleId, now }: { tx: Db; saleId: string; now: string }): Promise<void> {
  const sale = await one<{ subtotal: number; discount: number }>(tx, "SELECT subtotal, discount FROM sale WHERE id = ?", [saleId]);
  const lines = await tx.select<{ id: string; item_id: string | null; category_id_snapshot: string | null; staff_id: string | null; qty: number; line_total: number }>(
    "SELECT id, item_id, category_id_snapshot, staff_id, qty, line_total FROM sale_line WHERE sale_id = ? AND staff_id IS NOT NULL",
    [saleId],
  );
  if (!lines.length || !sale) return;
  const rules = await tx.select<CommissionRule>("SELECT id, staff_id, item_id, category_id, type, value FROM commission_rule WHERE deleted_at IS NULL");
  for (const l of lines) {
    // Commission base = line total minus its share of the cart discount.
    const share = sale.subtotal > 0 ? Math.round((sale.discount * l.line_total) / sale.subtotal) : 0;
    const base = l.line_total - share;
    const rule = pickRule(rules, { staffId: l.staff_id!, itemId: l.item_id, categoryId: l.category_id_snapshot });
    const amount = rule ? commissionAmount(rule, base, l.qty) : 0;
    await tx.execute(
      "INSERT INTO sale_line_commission (id, sale_line_id, staff_id, rule_id, base, amount, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [newId(), l.id, l.staff_id!, rule?.id ?? null, base, amount, now],
    );
  }
}

/** Refund lines take back the matching share of the original commission. */
async function afterRefundSaved({ tx, saleId, now }: { tx: Db; saleId: string; now: string }): Promise<void> {
  const lines = await tx.select<{ id: string; refund_of_line_id: string; qty: number }>(
    "SELECT id, refund_of_line_id, qty FROM sale_line WHERE sale_id = ? AND refund_of_line_id IS NOT NULL",
    [saleId],
  );
  for (const l of lines) {
    const orig = await one<{ staff_id: string; rule_id: string | null; base: number; amount: number; qty: number }>(
      tx,
      `SELECT c.staff_id, c.rule_id, c.base, c.amount, ol.qty FROM sale_line_commission c
       JOIN sale_line ol ON ol.id = c.sale_line_id WHERE c.sale_line_id = ?`,
      [l.refund_of_line_id],
    );
    if (!orig) continue;
    const prev = await one<{ qty: number; amount: number; base: number }>(
      tx,
      `SELECT COALESCE(-SUM(rl.qty), 0) AS qty, COALESCE(SUM(c.amount), 0) AS amount, COALESCE(SUM(c.base), 0) AS base
       FROM sale_line rl JOIN sale_line_commission c ON c.sale_line_id = rl.id
       WHERE rl.refund_of_line_id = ? AND rl.id <> ?`,
      [l.refund_of_line_id, l.id],
    );
    const refundedQty = -l.qty;
    const fully = prev!.qty + refundedQty === orig.qty;
    const amount = fully ? -(orig.amount + prev!.amount) : -Math.round((orig.amount * refundedQty) / orig.qty);
    const base = fully ? -(orig.base + prev!.base) : -Math.round((orig.base * refundedQty) / orig.qty);
    await tx.execute(
      "INSERT INTO sale_line_commission (id, sale_line_id, staff_id, rule_id, base, amount, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [newId(), l.id, orig.staff_id, orig.rule_id, base, amount, now],
    );
  }
}

export const servicesModule: ModuleManifest = {
  key: SERVICES_KEY,
  migrations: [{ id: "services/0001", sql: SCHEMA }],
  permissions: [{ action: "services.commissions.manage", roles: [] }],
  checkout: {
    requireStaffOnServiceLines: true,
    afterSaleSaved,
    afterRefundSaved,
  },
};

// ---- Rules management -------------------------------------------------------

export function listRules(ctx: PosContext): Promise<(CommissionRule & { staff_name: string | null; item_name: string | null; category_name: string | null })[]> {
  return ctx.db.select(
    `SELECT r.id, r.staff_id, r.item_id, r.category_id, r.type, r.value,
       s.name AS staff_name, i.name_fr || ' | ' || i.name_ar AS item_name, c.name_fr || ' | ' || c.name_ar AS category_name
     FROM commission_rule r LEFT JOIN staff s ON s.id = r.staff_id LEFT JOIN item i ON i.id = r.item_id LEFT JOIN category c ON c.id = r.category_id
     WHERE r.deleted_at IS NULL
     ORDER BY s.name IS NOT NULL, s.name, r.item_id IS NOT NULL, r.category_id IS NOT NULL`,
  );
}

export async function saveRule(
  ctx: PosContext,
  actor: Actor,
  input: Omit<CommissionRule, "id"> & { id?: string },
): Promise<string> {
  await requirePermission(ctx.db, actor, "services.commissions.manage");
  assertInt(input.value);
  assert(input.value >= 0 && (input.type === "fixed" || input.value <= 100), "invalid_commission");
  assert(!(input.item_id && input.category_id), "invalid_commission_target");
  const now = isoNow(ctx.clock);
  let id = input.id ?? newId();
  await ctx.db.transaction(async (tx) => {
    // Same target saved twice = update the existing rule.
    const same = await one<{ id: string }>(
      tx,
      `SELECT id FROM commission_rule WHERE deleted_at IS NULL AND COALESCE(staff_id,'') = ? AND COALESCE(item_id,'') = ? AND COALESCE(category_id,'') = ?`,
      [input.staff_id ?? "", input.item_id ?? "", input.category_id ?? ""],
    );
    if (same && same.id !== input.id) {
      if (input.id) await tx.execute("UPDATE commission_rule SET deleted_at = ? WHERE id = ?", [now, input.id]);
      id = same.id;
    }
    const exists = await one(tx, "SELECT id FROM commission_rule WHERE id = ? AND deleted_at IS NULL", [id]);
    if (exists) {
      await tx.execute(
        "UPDATE commission_rule SET staff_id = ?, item_id = ?, category_id = ?, type = ?, value = ?, updated_at = ? WHERE id = ?",
        [input.staff_id, input.item_id, input.category_id, input.type, input.value, now, id],
      );
    } else {
      await tx.execute(
        "INSERT INTO commission_rule (id, staff_id, item_id, category_id, type, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [id, input.staff_id, input.item_id, input.category_id, input.type, input.value, now, now],
      );
    }
    await audit(tx, { staffId: actor.id, action: "commission.save", entity: "commission_rule", entityId: id, after: input, now });
  });
  return id;
}

/** Soft delete: past commissions keep pointing at the rule that produced them. */
export async function deleteRule(ctx: PosContext, actor: Actor, id: string): Promise<void> {
  await requirePermission(ctx.db, actor, "services.commissions.manage");
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const before = await one(tx, "SELECT * FROM commission_rule WHERE id = ? AND deleted_at IS NULL", [id]);
    assert(before, "not_found");
    await tx.execute("UPDATE commission_rule SET deleted_at = ?, updated_at = ? WHERE id = ?", [now, now, id]);
    await audit(tx, { staffId: actor.id, action: "commission.delete", entity: "commission_rule", entityId: id, before, now });
  });
}

export async function setServiceDuration(ctx: PosContext, actor: Actor, itemId: string, minutes: number): Promise<void> {
  await requirePermission(ctx.db, actor, ACTIONS.catalogManage);
  assertInt(minutes);
  assert(minutes >= 0, "invalid_duration");
  await ctx.db.execute(
    "INSERT INTO service_detail (item_id, duration_min) VALUES (?, ?) ON CONFLICT(item_id) DO UPDATE SET duration_min = excluded.duration_min",
    [itemId, minutes],
  );
}

export async function getServiceDuration(ctx: PosContext, itemId: string): Promise<number> {
  const r = await one<{ duration_min: number }>(ctx.db, "SELECT duration_min FROM service_detail WHERE item_id = ?", [itemId]);
  return r?.duration_min ?? 0;
}

// ---- Earnings report --------------------------------------------------------

export interface StaffEarnings {
  staff_id: string;
  staff_name: string;
  services: number;
  revenue: number;
  commission: number;
}

/** What each staff member brought in and earned. Voided sales excluded; refunds subtract. */
export function staffEarnings(db: Db, scope: Scope): Promise<StaffEarnings[]> {
  return db.select<StaffEarnings>(
    `SELECT c.staff_id, MAX(st.name) AS staff_name,
       SUM(CASE WHEN l.kind_snapshot = 'service' THEN l.qty ELSE 0 END) AS services,
       SUM(c.base) AS revenue, SUM(c.amount) AS commission
     FROM sale_line_commission c
     JOIN sale_line l ON l.id = c.sale_line_id
     JOIN sale s ON s.id = l.sale_id
     JOIN staff st ON st.id = c.staff_id
     WHERE ${scope.where} AND s.status <> 'voided'
     GROUP BY c.staff_id ORDER BY revenue DESC`,
    scope.params,
  );
}
