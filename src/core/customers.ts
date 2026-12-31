import { audit } from "./audit";
import type { PosContext } from "./context";
import type { Db } from "./db/types";
import { one, scalar } from "./db/types";
import { ACTIONS, requirePermission, type Actor } from "./permissions";
import { requireOpenShift } from "./shifts";
import { assert, assertInt, isoNow, newId } from "./util";

export interface Customer {
  id: string;
  name: string;
  phone: string;
  credit_limit: number | null;
  notes: string;
  balance: number;
}

export interface LedgerEntry {
  id: string;
  kind: "credit_sale" | "repayment" | "adjustment";
  method: "cash" | "transfer" | null;
  amount: number;
  note: string;
  sale_id: string | null;
  sale_number: string | null;
  staff_name: string | null;
  created_at: string;
  running_balance: number;
}

const SELECT = `SELECT c.id, c.name, c.phone, c.credit_limit, c.notes,
  COALESCE((SELECT SUM(amount) FROM customer_ledger l WHERE l.customer_id = c.id), 0) AS balance
  FROM customer c`;

function customerFilter(search?: string): { where: string; params: string[] } {
  const q = search?.trim();
  return q
    ? { where: "c.deleted_at IS NULL AND (c.name LIKE ? OR c.phone LIKE ?)", params: [`%${q}%`, `%${q.replace(/\s/g, "")}%`] }
    : { where: "c.deleted_at IS NULL", params: [] };
}

/** By name, the first `limit` (500 unless said otherwise). */
export function listCustomers(ctx: PosContext, opts: { search?: string; withDebtOnly?: boolean; limit?: number } = {}): Promise<Customer[]> {
  const { where, params } = customerFilter(opts.search);
  const sql = `SELECT * FROM (${SELECT} WHERE ${where}) ${opts.withDebtOnly ? "WHERE balance > 0" : ""} ORDER BY name LIMIT ?`;
  return ctx.db.select<Customer>(sql, [...params, opts.limit ?? 500]);
}

/** What all the customers matching the search owe together, however many they are. */
export function totalDebt(ctx: PosContext, search?: string): Promise<number> {
  const { where, params } = customerFilter(search);
  return scalar<number>(ctx.db, `SELECT COALESCE(SUM(balance), 0) FROM (${SELECT} WHERE ${where}) WHERE balance > 0`, params);
}

export async function getCustomer(ctx: PosContext, id: string): Promise<Customer | undefined> {
  return one<Customer>(ctx.db, `${SELECT} WHERE c.id = ?`, [id]);
}

export function customerBalance(db: Db, customerId: string): Promise<number> {
  return scalar<number>(db, "SELECT COALESCE(SUM(amount), 0) FROM customer_ledger WHERE customer_id = ?", [customerId]);
}

export async function saveCustomer(
  ctx: PosContext,
  actor: Actor,
  input: { id?: string; name: string; phone?: string; credit_limit?: number | null; notes?: string },
): Promise<string> {
  await requirePermission(ctx.db, actor, ACTIONS.customerManage);
  assert(input.name.trim(), "name_required");
  if (input.credit_limit != null) { assertInt(input.credit_limit); assert(input.credit_limit >= 0, "invalid_amount"); }
  const phone = (input.phone ?? "").replace(/\s/g, "");
  const now = isoNow(ctx.clock);
  const id = input.id ?? newId();
  if (input.id) {
    await ctx.db.execute(
      "UPDATE customer SET name = ?, phone = ?, credit_limit = ?, notes = ?, updated_at = ? WHERE id = ?",
      [input.name.trim(), phone, input.credit_limit ?? null, input.notes ?? "", now, id],
    );
  } else {
    await ctx.db.execute(
      "INSERT INTO customer (id, name, phone, credit_limit, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [id, input.name.trim(), phone, input.credit_limit ?? null, input.notes ?? "", now, now],
    );
  }
  return id;
}

export async function ledger(ctx: PosContext, customerId: string): Promise<LedgerEntry[]> {
  const rows = await ctx.db.select<Omit<LedgerEntry, "running_balance">>(
    `SELECT l.id, l.kind, l.method, l.amount, l.note, l.sale_id, s.number AS sale_number, st.name AS staff_name, l.created_at
     FROM customer_ledger l
     LEFT JOIN sale s ON s.id = l.sale_id
     LEFT JOIN staff st ON st.id = l.staff_id
     WHERE l.customer_id = ? ORDER BY l.created_at, l.rowid`,
    [customerId],
  );
  let bal = 0;
  return rows.map((r) => ({ ...r, running_balance: (bal += r.amount) }));
}

/** Customer pays back part of their kridi. Cash repayments count toward the open shift's drawer. */
export async function recordRepayment(
  ctx: PosContext,
  actor: Actor,
  input: { customerId: string; amount: number; method: "cash" | "transfer"; note?: string },
): Promise<string> {
  await requirePermission(ctx.db, actor, ACTIONS.customerRepayment);
  assertInt(input.amount);
  assert(input.amount > 0, "invalid_amount");
  const now = isoNow(ctx.clock);
  const id = newId();
  await ctx.db.transaction(async (tx) => {
    const shift = await requireOpenShift({ ...ctx, db: tx });
    const c = await one(tx, "SELECT id FROM customer WHERE id = ? AND deleted_at IS NULL", [input.customerId]);
    assert(c, "not_found");
    await tx.execute(
      `INSERT INTO customer_ledger (id, customer_id, shift_id, kind, method, amount, note, staff_id, created_at)
       VALUES (?, ?, ?, 'repayment', ?, ?, ?, ?, ?)`,
      [id, input.customerId, shift.id, input.method, -input.amount, input.note ?? "", actor.id, now],
    );
  });
  return id;
}

/** Manual correction of a balance (forgotten debt, write-off). Owner/manager only, audited. */
export async function recordAdjustment(
  ctx: PosContext,
  actor: Actor,
  input: { customerId: string; amount: number; note: string },
): Promise<string> {
  await requirePermission(ctx.db, actor, ACTIONS.customerAdjust);
  assertInt(input.amount);
  assert(input.amount !== 0, "invalid_amount");
  assert(input.note.trim(), "reason_required");
  const now = isoNow(ctx.clock);
  const id = newId();
  await ctx.db.transaction(async (tx) => {
    await tx.execute(
      `INSERT INTO customer_ledger (id, customer_id, kind, amount, note, staff_id, created_at)
       VALUES (?, ?, 'adjustment', ?, ?, ?, ?)`,
      [id, input.customerId, input.amount, input.note.trim(), actor.id, now],
    );
    await audit(tx, { staffId: actor.id, action: "customer.adjust", entity: "customer", entityId: input.customerId, after: { amount: input.amount, note: input.note }, now });
  });
  return id;
}
