/**
 * Money paid in advance (repair deposit, cake pre-order) and walk-in customers.
 *
 * A deposit is a 'repayment' on the customer's account: their balance goes
 * negative (credit in their favour), cash deposits count in the day's expected
 * cash, and at pick-up the checkout pays with the 'credit' method from it.
 */
import type { PosContext } from "./context";
import { one, type Db } from "./db/types";
import { requireOpenShift } from "./shifts";
import { assert, newId } from "./util";

/**
 * Takes money in advance on a customer's account (repair deposit, pre-order):
 * a repayment entry, so their balance goes below zero (money in their
 * favour) and a cash deposit counts in the open drawer.
 */
export async function takeDeposit(tctx: PosContext, input: { customerId: string; amount: number; method: "cash" | "transfer"; note: string; staffId: string; now: string }): Promise<void> {
  const db = tctx.db;
  const shift = await requireOpenShift(tctx);
  await db.execute(
    `INSERT INTO customer_ledger (id, customer_id, shift_id, kind, method, amount, note, staff_id, created_at)
     VALUES (?, ?, ?, 'repayment', ?, ?, ?, ?, ?)`,
    [newId(), input.customerId, shift.id, input.method, -input.amount, input.note, input.staffId, input.now],
  );
}

/** Gives a deposit back in cash: out of the drawer, and off the customer's account. */
export async function returnDeposit(tctx: PosContext, input: { customerId: string; amount: number; note: string; staffId: string; now: string }): Promise<void> {
  const db = tctx.db;
  const shift = await requireOpenShift(tctx);
  await db.execute("INSERT INTO cash_movement (id, shift_id, kind, reason, amount, staff_id, created_at) VALUES (?, ?, 'out', ?, ?, ?, ?)", [newId(), shift.id, input.note, input.amount, input.staffId, input.now]);
  await db.execute(
    "INSERT INTO customer_ledger (id, customer_id, shift_id, kind, amount, note, staff_id, created_at) VALUES (?, ?, ?, 'adjustment', ?, ?, ?, ?)",
    [newId(), input.customerId, shift.id, input.amount, input.note, input.staffId, input.now],
  );
}

/** Finds a customer by phone, or creates one. */
export async function findOrCreateCustomer(db: Db, name: string, phone: string, now: string): Promise<string> {
  const p = phone.replace(/\s/g, "");
  if (p) {
    const c = await one<{ id: string }>(db, "SELECT id FROM customer WHERE phone = ? AND deleted_at IS NULL ORDER BY created_at LIMIT 1", [p]);
    if (c) return c.id;
  }
  assert(name.trim(), "name_required");
  const id = newId();
  await db.execute("INSERT INTO customer (id, name, phone, credit_limit, notes, created_at, updated_at) VALUES (?, ?, ?, NULL, '', ?, ?)", [id, name.trim(), p, now, now]);
  return id;
}

