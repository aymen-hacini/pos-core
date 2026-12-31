/**
 * Suppliers (grocery, boutique, hardware, any shop that buys stock).
 *
 * A purchase is a delivery from a supplier: its lines put stock on the shelf
 * through the inventory ledger (and update the cost), and its total goes on
 * the supplier's account. Payments to the supplier bring the account down; a
 * cash payment during an open shift also takes the money out of the drawer, so
 * the till stays right. Balance = SUM(amount): positive = the shop owes.
 */
import { receiveLot } from "../expiry";
import { audit } from "../../core/audit";
import type { PosContext } from "../../core/context";
import type { Db } from "../../core/db/types";
import { one, scalar } from "../../core/db/types";
import type { ModuleManifest } from "../../core/modules";
import { requirePermission, type Actor } from "../../core/permissions";
import { addCashMovement, getOpenShift } from "../../core/shifts";
import { assert, assertInt, isoNow, localDate, newId } from "../../core/util";
import { restock } from "../inventory";

export const SUPPLIERS_KEY = "suppliers";
export const SUPPLIERS_MANAGE = "suppliers.manage";

const SCHEMA = /* sql */ `
CREATE TABLE supplier (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  nif TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE purchase (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  supplier_id TEXT NOT NULL REFERENCES supplier(id),
  reference TEXT NOT NULL DEFAULT '',
  total INTEGER NOT NULL CHECK (total >= 0),
  business_date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  staff_id TEXT REFERENCES staff(id),
  created_at TEXT NOT NULL
);
CREATE INDEX purchase_supplier ON purchase(supplier_id);

CREATE TABLE purchase_line (
  id TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL REFERENCES purchase(id),
  item_id TEXT NOT NULL REFERENCES item(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0),
  line_total INTEGER NOT NULL,
  CHECK (line_total = qty * unit_cost)
);
CREATE INDEX purchase_line_purchase ON purchase_line(purchase_id);

-- Positive = the shop owes more (a delivery), negative = paid.
CREATE TABLE supplier_ledger (
  id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES supplier(id),
  purchase_id TEXT REFERENCES purchase(id),
  kind TEXT NOT NULL CHECK (kind IN ('purchase','payment','adjustment')),
  method TEXT CHECK (method IS NULL OR method IN ('cash','transfer','cheque')),
  amount INTEGER NOT NULL CHECK (amount <> 0),
  note TEXT NOT NULL DEFAULT '',
  staff_id TEXT REFERENCES staff(id),
  created_at TEXT NOT NULL,
  CHECK (kind <> 'payment' OR (amount < 0 AND method IS NOT NULL)),
  CHECK (kind <> 'purchase' OR (amount > 0 AND purchase_id IS NOT NULL))
);
CREATE INDEX supplier_ledger_supplier ON supplier_ledger(supplier_id);

CREATE TRIGGER purchase_append_only_u BEFORE UPDATE ON purchase BEGIN SELECT RAISE(ABORT, 'purchases are append-only'); END;
CREATE TRIGGER purchase_append_only_d BEFORE DELETE ON purchase BEGIN SELECT RAISE(ABORT, 'purchases are append-only'); END;
CREATE TRIGGER purchase_line_append_only_u BEFORE UPDATE ON purchase_line BEGIN SELECT RAISE(ABORT, 'purchases are append-only'); END;
CREATE TRIGGER purchase_line_append_only_d BEFORE DELETE ON purchase_line BEGIN SELECT RAISE(ABORT, 'purchases are append-only'); END;
CREATE TRIGGER supplier_ledger_append_only_u BEFORE UPDATE ON supplier_ledger BEGIN SELECT RAISE(ABORT, 'ledger entries are append-only'); END;
CREATE TRIGGER supplier_ledger_append_only_d BEFORE DELETE ON supplier_ledger BEGIN SELECT RAISE(ABORT, 'ledger entries are append-only'); END;
`;

export const suppliersModule: ModuleManifest = {
  key: SUPPLIERS_KEY,
  migrations: [
    { id: "suppliers/0001", sql: SCHEMA },
    {
      // Cloud sync may renumber a purchase whose number another till took first.
      id: "suppliers/0002",
      sql: `DROP TRIGGER purchase_append_only_u;
CREATE TRIGGER purchase_append_only_u BEFORE UPDATE ON purchase
WHEN (SELECT bypass FROM sync_state WHERE id = 1) = 0
BEGIN SELECT RAISE(ABORT, 'purchases are append-only'); END;`,
    },
    {
      // Supplier debts: payment terms per supplier and a due date per delivery.
      id: "suppliers/0003",
      sql: `CREATE TABLE supplier_terms (
  supplier_id TEXT PRIMARY KEY REFERENCES supplier(id),
  days INTEGER NOT NULL CHECK (days BETWEEN 0 AND 365),
  updated_at TEXT NOT NULL
);
CREATE TABLE purchase_due (
  purchase_id TEXT PRIMARY KEY REFERENCES purchase(id),
  due_on TEXT NOT NULL CHECK (due_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
);`,
    },
    // The reorder list looks for the last supplier of every product.
    { id: "suppliers/0004", sql: "CREATE INDEX purchase_line_item ON purchase_line(item_id);" },
  ],
  permissions: [{ action: SUPPLIERS_MANAGE, roles: ["manager"] }],
};

export interface Supplier {
  id: string;
  name: string;
  phone: string;
  address: string;
  nif: string;
  notes: string;
  balance: number;
  last_purchase_at: string | null;
  /** Days the supplier gives to pay a delivery (0 = cash on delivery / no term). */
  terms_days: number;
}

export function listSuppliers(ctx: PosContext, opts: { search?: string } = {}): Promise<Supplier[]> {
  const q = opts.search?.trim();
  return ctx.db.select<Supplier>(
    `SELECT s.id, s.name, s.phone, s.address, s.nif, s.notes,
       COALESCE((SELECT SUM(amount) FROM supplier_ledger l WHERE l.supplier_id = s.id), 0) AS balance,
       (SELECT MAX(created_at) FROM purchase p WHERE p.supplier_id = s.id) AS last_purchase_at,
       COALESCE((SELECT days FROM supplier_terms t WHERE t.supplier_id = s.id), 0) AS terms_days
     FROM supplier s WHERE s.deleted_at IS NULL ${q ? "AND (s.name LIKE ? OR s.phone LIKE ?)" : ""}
     ORDER BY s.name`,
    q ? [`%${q}%`, `%${q}%`] : [],
  );
}

export function supplierBalance(db: Db, supplierId: string): Promise<number> {
  return scalar<number>(db, "SELECT COALESCE(SUM(amount), 0) FROM supplier_ledger WHERE supplier_id = ?", [supplierId]) as Promise<number>;
}

export async function saveSupplier(ctx: PosContext, actor: Actor, input: { id?: string; name: string; phone?: string; address?: string; nif?: string; notes?: string; termsDays?: number }): Promise<string> {
  await requirePermission(ctx.db, actor, SUPPLIERS_MANAGE);
  const name = input.name.trim();
  assert(name, "name_required");
  const now = isoNow(ctx.clock);
  const id = input.id ?? newId();
  const v = [name, input.phone?.trim() ?? "", input.address?.trim() ?? "", input.nif?.trim() ?? "", input.notes?.trim() ?? ""];
  if (input.id) {
    const res = await ctx.db.execute("UPDATE supplier SET name = ?, phone = ?, address = ?, nif = ?, notes = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL", [...v, now, id]);
    assert(res.changes === 1, "not_found");
  } else {
    await ctx.db.execute("INSERT INTO supplier (id, name, phone, address, nif, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [id, ...v, now, now]);
  }
  if (input.termsDays !== undefined) {
    assertInt(input.termsDays, "invalid_qty");
    assert(input.termsDays >= 0 && input.termsDays <= 365, "invalid_qty");
    await ctx.db.execute(
      `INSERT INTO supplier_terms (supplier_id, days, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(supplier_id) DO UPDATE SET days = excluded.days, updated_at = excluded.updated_at`,
      [id, input.termsDays, now],
    );
  }
  return id;
}

export async function deleteSupplier(ctx: PosContext, actor: Actor, id: string): Promise<void> {
  await requirePermission(ctx.db, actor, SUPPLIERS_MANAGE);
  assert((await supplierBalance(ctx.db, id)) === 0, "supplier_has_balance");
  const now = isoNow(ctx.clock);
  await ctx.db.execute("UPDATE supplier SET deleted_at = ?, updated_at = ? WHERE id = ?", [now, now, id]);
}

export interface PurchaseInput {
  supplierId: string;
  /** expiresOn (YYYY-MM-DD) and lotCode, with the expiry module: the line becomes a dated lot. */
  lines: { itemId: string; qty: number; unitCost: number; expiresOn?: string; lotCode?: string }[];
  reference?: string;
  note?: string;
  /** Paid on delivery (optional). */
  payment?: { amount: number; method: "cash" | "transfer" | "cheque" };
  /** When the rest must be paid (YYYY-MM-DD). Defaults to the supplier's terms. */
  dueOn?: string | null;
}

/**
 * Receives a delivery: stock in for every line (cost updated), the total on
 * the supplier's account, and an optional payment on the spot.
 */
export async function receivePurchase(ctx: PosContext, actor: Actor, input: PurchaseInput): Promise<{ id: string; number: number; total: number }> {
  await requirePermission(ctx.db, actor, SUPPLIERS_MANAGE);
  assert(input.lines.length > 0, "empty_cart");
  for (const l of input.lines) {
    assertInt(l.qty, "invalid_qty"); assert(l.qty > 0, "invalid_qty");
    assertInt(l.unitCost); assert(l.unitCost >= 0, "invalid_amount");
  }
  const total = input.lines.reduce((s, l) => s + l.qty * l.unitCost, 0);
  if (input.payment) { assertInt(input.payment.amount); assert(input.payment.amount > 0 && input.payment.amount <= total, "invalid_amount"); }
  const now = ctx.clock.now();
  const iso = now.toISOString();
  const id = newId();
  let number = 0;
  await ctx.db.transaction(async (tx) => {
    const sup = await one<{ id: string; name: string }>(tx, "SELECT id, name FROM supplier WHERE id = ? AND deleted_at IS NULL", [input.supplierId]);
    assert(sup, "not_found");
    number = (await scalar<number>(tx, "SELECT COALESCE(MAX(number), 0) + 1 FROM purchase"))!;
    await tx.execute(
      "INSERT INTO purchase (id, number, supplier_id, reference, total, business_date, note, staff_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, number, sup.id, input.reference?.trim() ?? "", total, localDate(now), input.note?.trim() ?? "", actor.id, iso],
    );
    const txCtx = { ...ctx, db: tx };
    for (const l of input.lines) {
      await tx.execute("INSERT INTO purchase_line (id, purchase_id, item_id, qty, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?)", [newId(), id, l.itemId, l.qty, l.unitCost, l.qty * l.unitCost]);
      const note = `${sup.name} · BR ${number}${input.reference ? ` · ${input.reference}` : ""}`;
      if (l.expiresOn) await receiveLot(txCtx, actor, { itemId: l.itemId, qty: l.qty, unitCost: l.unitCost, expiresOn: l.expiresOn, code: l.lotCode, note });
      else await restock(txCtx, actor, { itemId: l.itemId, qty: l.qty, unitCost: l.unitCost, note });
    }
    if (total > 0) {
      await tx.execute(
        "INSERT INTO supplier_ledger (id, supplier_id, purchase_id, kind, amount, staff_id, created_at) VALUES (?, ?, ?, 'purchase', ?, ?, ?)",
        [newId(), sup.id, id, total, actor.id, iso],
      );
    }
    if (input.payment) await insertPayment(txCtx, actor, sup, input.payment.amount, input.payment.method, `BR ${number}`, iso);
    let due = input.dueOn ?? null;
    if (due === null && input.dueOn === undefined) {
      const days = await scalar<number | null>(tx, "SELECT COALESCE((SELECT days FROM supplier_terms WHERE supplier_id = ?), 0)", [sup.id]);
      if (days) due = addDays(localDate(now), days);
    }
    if (due) {
      assert(/^\d{4}-\d{2}-\d{2}$/.test(due), "invalid_date");
      await tx.execute("INSERT INTO purchase_due (purchase_id, due_on) VALUES (?, ?)", [id, due]);
    }
  });
  return { id, number, total };
}

async function insertPayment(ctx: PosContext, actor: Actor, sup: { id: string; name: string }, amount: number, method: "cash" | "transfer" | "cheque", note: string, iso: string) {
  await ctx.db.execute(
    "INSERT INTO supplier_ledger (id, supplier_id, kind, method, amount, note, staff_id, created_at) VALUES (?, ?, 'payment', ?, ?, ?, ?, ?)",
    [newId(), sup.id, method, -amount, note, actor.id, iso],
  );
  // Cash from the drawer during a shift is a cash-out, so the count at closing stays right.
  if (method === "cash" && (await getOpenShift(ctx))) {
    await addCashMovement(ctx, actor, { kind: "out", amount, reason: `${sup.name}${note ? ` · ${note}` : ""}` });
  }
}

/** Pays (part of) what the shop owes a supplier. */
export async function paySupplier(ctx: PosContext, actor: Actor, input: { supplierId: string; amount: number; method: "cash" | "transfer" | "cheque"; note?: string }): Promise<void> {
  await requirePermission(ctx.db, actor, SUPPLIERS_MANAGE);
  assertInt(input.amount);
  assert(input.amount > 0, "invalid_amount");
  const iso = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const sup = await one<{ id: string; name: string }>(tx, "SELECT id, name FROM supplier WHERE id = ? AND deleted_at IS NULL", [input.supplierId]);
    assert(sup, "not_found");
    await insertPayment({ ...ctx, db: tx }, actor, sup, input.amount, input.method, input.note?.trim() ?? "", iso);
    await audit(tx, { staffId: actor.id, action: "supplier.payment", entity: "supplier", entityId: sup.id, after: { amount: input.amount, method: input.method }, now: iso });
  });
}

export interface SupplierEntry {
  id: string;
  kind: "purchase" | "payment" | "adjustment";
  method: string | null;
  amount: number;
  note: string;
  purchase_number: number | null;
  reference: string | null;
  created_at: string;
  balance: number;
}

export function supplierLedger(ctx: PosContext, supplierId: string): Promise<SupplierEntry[]> {
  return ctx.db.select<SupplierEntry>(
    `SELECT l.id, l.kind, l.method, l.amount, l.note, p.number AS purchase_number, p.reference, l.created_at,
       SUM(l.amount) OVER (ORDER BY l.created_at, l.rowid) AS balance
     FROM supplier_ledger l LEFT JOIN purchase p ON p.id = l.purchase_id
     WHERE l.supplier_id = ? ORDER BY l.created_at DESC, l.rowid DESC`,
    [supplierId],
  );
}

export function purchaseLines(ctx: PosContext, purchaseId: string) {
  return ctx.db.select<{ item_id: string; name_ar: string; name_fr: string; qty: number; unit_cost: number; line_total: number }>(
    `SELECT l.item_id, i.name_ar, i.name_fr, l.qty, l.unit_cost, l.line_total FROM purchase_line l JOIN item i ON i.id = l.item_id WHERE l.purchase_id = ?`,
    [purchaseId],
  );
}

/** What the shop owes all suppliers together. */
export function totalOwed(db: Db): Promise<number> {
  return scalar<number>(db, "SELECT COALESCE(SUM(amount), 0) FROM supplier_ledger") as Promise<number>;
}

/** YYYY-MM-DD plus n days (calendar, no time zone surprises). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return localDate(new Date(y!, m! - 1, d! + n));
}

// ---- Debts ------------------------------------------------------------------

export interface UnpaidDelivery {
  supplier_id: string;
  supplier_name: string;
  supplier_phone: string;
  purchase_id: string | null;
  number: number | null;
  reference: string;
  date: string;
  total: number;
  /** What is still unpaid on it (payments settle the oldest deliveries first). */
  unpaid: number;
  due_on: string | null;
  status: "overdue" | "soon" | "later" | "none";
}

export interface DebtOverview {
  owed: number;
  overdue: number;
  /** Due in the next `soonDays` days (not yet overdue). */
  dueSoon: number;
  deliveries: UnpaidDelivery[];
}

/**
 * What the shop owes, delivery by delivery. Payments pay off the oldest
 * deliveries first, so each delivery shows what is left of it and when it is due.
 */
export async function supplierDebts(ctx: PosContext, today: string, soonDays = 7): Promise<DebtOverview> {
  const rows = await ctx.db.select<{ supplier_id: string; name: string; phone: string; amount: number; purchase_id: string | null; number: number | null; reference: string | null; business_date: string | null; created_at: string; due_on: string | null }>(
    `SELECT l.supplier_id, s.name, s.phone, l.amount, l.purchase_id, p.number, p.reference, p.business_date, l.created_at, d.due_on
     FROM supplier_ledger l JOIN supplier s ON s.id = l.supplier_id
     LEFT JOIN purchase p ON p.id = l.purchase_id LEFT JOIN purchase_due d ON d.purchase_id = l.purchase_id
     ORDER BY l.supplier_id, l.created_at, l.rowid`,
  );
  const soon = addDays(today, soonDays);
  const out: UnpaidDelivery[] = [];
  const bySupplier = new Map<string, typeof rows>();
  for (const r of rows) bySupplier.set(r.supplier_id, [...(bySupplier.get(r.supplier_id) ?? []), r]);
  for (const list of bySupplier.values()) {
    let paid = -list.filter((r) => r.amount < 0).reduce((n, r) => n + r.amount, 0);
    for (const r of list.filter((x) => x.amount > 0)) {
      const used = Math.min(paid, r.amount);
      paid -= used;
      const unpaid = r.amount - used;
      if (unpaid <= 0) continue;
      const status = !r.due_on ? "none" : r.due_on < today ? "overdue" : r.due_on <= soon ? "soon" : "later";
      out.push({
        supplier_id: r.supplier_id, supplier_name: r.name, supplier_phone: r.phone, purchase_id: r.purchase_id, number: r.number,
        reference: r.reference ?? "", date: r.business_date ?? r.created_at.slice(0, 10), total: r.amount, unpaid, due_on: r.due_on, status,
      });
    }
  }
  const rank = { overdue: 0, soon: 1, later: 2, none: 3 } as const;
  out.sort((a, b) => rank[a.status] - rank[b.status] || (a.due_on ?? a.date).localeCompare(b.due_on ?? b.date));
  return {
    owed: out.reduce((n, d) => n + d.unpaid, 0),
    overdue: out.filter((d) => d.status === "overdue").reduce((n, d) => n + d.unpaid, 0),
    dueSoon: out.filter((d) => d.status === "soon").reduce((n, d) => n + d.unpaid, 0),
    deliveries: out,
  };
}
