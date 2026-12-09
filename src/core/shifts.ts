import { audit } from "./audit";
import type { PosContext } from "./context";
import type { Db } from "./db/types";
import { one, scalar } from "./db/types";
import { sumDenominations, type DenominationCount } from "./money";
import { ACTIONS, requirePermission, type Actor } from "./permissions";
import { getLocalDevice } from "./shop";
import { assert, assertInt, isoNow, localDate, newId } from "./util";

export interface Shift {
  id: string;
  device_id: string;
  opened_by: string;
  opened_at: string;
  business_date: string;
  opening_float: number;
  closed_by: string | null;
  closed_at: string | null;
  counted_cash: number | null;
  counted_json: string | null;
  expected_cash: number | null;
  note: string;
}

export async function getOpenShift(ctx: PosContext): Promise<Shift | undefined> {
  const device = await getLocalDevice(ctx);
  return one<Shift>(ctx.db, "SELECT * FROM shift WHERE device_id = ? AND closed_at IS NULL", [device.id]);
}

export async function requireOpenShift(ctx: PosContext): Promise<Shift> {
  const s = await getOpenShift(ctx);
  assert(s, "no_open_shift", "open a shift first");
  return s;
}

export async function getShift(ctx: PosContext, id: string): Promise<Shift | undefined> {
  return one<Shift>(ctx.db, "SELECT * FROM shift WHERE id = ?", [id]);
}

export function listShifts(ctx: PosContext, limit = 60): Promise<(Shift & { opened_by_name: string; closed_by_name: string | null })[]> {
  return ctx.db.select(
    `SELECT sh.*, o.name AS opened_by_name, c.name AS closed_by_name FROM shift sh
     JOIN staff o ON o.id = sh.opened_by LEFT JOIN staff c ON c.id = sh.closed_by
     ORDER BY sh.opened_at DESC LIMIT ?`,
    [limit],
  );
}

export async function openShift(ctx: PosContext, actor: Actor, openingFloat: number): Promise<Shift> {
  await requirePermission(ctx.db, actor, ACTIONS.shiftOpen);
  assertInt(openingFloat);
  assert(openingFloat >= 0, "invalid_amount");
  const device = await getLocalDevice(ctx);
  const now = ctx.clock.now();
  const id = newId();
  await ctx.db.transaction(async (tx) => {
    const open = await one(tx, "SELECT id FROM shift WHERE device_id = ? AND closed_at IS NULL", [device.id]);
    assert(!open, "shift_already_open");
    await tx.execute(
      `INSERT INTO shift (id, device_id, opened_by, opened_at, business_date, opening_float)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, device.id, actor.id, now.toISOString(), localDate(now), openingFloat],
    );
  });
  return (await getShift(ctx, id))!;
}

export async function addCashMovement(
  ctx: PosContext,
  actor: Actor,
  input: { kind: "in" | "out"; amount: number; reason: string },
): Promise<string> {
  await requirePermission(ctx.db, actor, ACTIONS.cashMove);
  assertInt(input.amount);
  assert(input.amount > 0, "invalid_amount");
  assert(input.reason.trim(), "reason_required");
  const id = newId();
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const shift = await requireOpenShift({ ...ctx, db: tx });
    if (input.kind === "out") {
      const expected = await expectedCash(tx, shift.id);
      assert(input.amount <= expected, "not_enough_cash", undefined, { expected });
    }
    await tx.execute(
      "INSERT INTO cash_movement (id, shift_id, kind, reason, amount, staff_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [id, shift.id, input.kind, input.reason.trim(), input.amount, actor.id, now],
    );
  });
  return id;
}

export function listCashMovements(ctx: PosContext, shiftId: string) {
  return ctx.db.select<{ id: string; kind: "in" | "out"; reason: string; amount: number; staff_name: string; created_at: string }>(
    `SELECT m.id, m.kind, m.reason, m.amount, s.name AS staff_name, m.created_at
     FROM cash_movement m JOIN staff s ON s.id = m.staff_id WHERE m.shift_id = ? ORDER BY m.created_at`,
    [shiftId],
  );
}

export interface CashBreakdown {
  openingFloat: number;
  cashSales: number;
  cashRefunds: number;
  cashRepayments: number;
  cashIn: number;
  cashOut: number;
  expected: number;
}

/**
 * What should be in the drawer: float + cash taken on sales (voided sales
 * excluded) - cash given back on refunds + cash kridi repayments + cash in - cash out.
 */
export async function cashBreakdown(db: Db, shiftId: string): Promise<CashBreakdown> {
  const shift = await one<Shift>(db, "SELECT * FROM shift WHERE id = ?", [shiftId]);
  assert(shift, "not_found");
  const row = await one<{ sales: number; refunds: number }>(
    db,
    `SELECT
       COALESCE(SUM(CASE WHEN s.kind = 'sale' THEN p.amount END), 0) AS sales,
       COALESCE(SUM(CASE WHEN s.kind = 'refund' THEN -p.amount END), 0) AS refunds
     FROM payment p JOIN sale s ON s.id = p.sale_id
     WHERE s.shift_id = ? AND p.method = 'cash' AND s.status <> 'voided'`,
    [shiftId],
  );
  const repayments = await scalar<number>(
    db,
    "SELECT COALESCE(-SUM(amount), 0) FROM customer_ledger WHERE shift_id = ? AND kind = 'repayment' AND method = 'cash'",
    [shiftId],
  );
  const moves = await one<{ cin: number; cout: number }>(
    db,
    `SELECT COALESCE(SUM(CASE WHEN kind = 'in' THEN amount END), 0) AS cin,
            COALESCE(SUM(CASE WHEN kind = 'out' THEN amount END), 0) AS cout
     FROM cash_movement WHERE shift_id = ?`,
    [shiftId],
  );
  const b = {
    openingFloat: shift.opening_float,
    cashSales: row!.sales,
    cashRefunds: row!.refunds,
    cashRepayments: repayments,
    cashIn: moves!.cin,
    cashOut: moves!.cout,
  };
  return { ...b, expected: b.openingFloat + b.cashSales - b.cashRefunds + b.cashRepayments + b.cashIn - b.cashOut };
}

export async function expectedCash(db: Db, shiftId: string): Promise<number> {
  return (await cashBreakdown(db, shiftId)).expected;
}

export async function closeShift(
  ctx: PosContext,
  actor: Actor,
  input: { counts: DenominationCount[]; note?: string },
): Promise<{ shiftId: string; expected: number; counted: number; difference: number }> {
  await requirePermission(ctx.db, actor, ACTIONS.shiftClose);
  const counted = sumDenominations(input.counts);
  const now = isoNow(ctx.clock);
  return ctx.db.transaction(async (tx) => {
    const shift = await requireOpenShift({ ...ctx, db: tx });
    const expected = await expectedCash(tx, shift.id);
    await tx.execute(
      `UPDATE shift SET closed_by = ?, closed_at = ?, counted_cash = ?, counted_json = ?, expected_cash = ?, note = ? WHERE id = ?`,
      [actor.id, now, counted, JSON.stringify(input.counts.filter((c) => c.count > 0)), expected, input.note ?? "", shift.id],
    );
    if (counted !== expected) {
      await audit(tx, { staffId: actor.id, action: "shift.close_difference", entity: "shift", entityId: shift.id, after: { expected, counted, difference: counted - expected }, now });
    }
    return { shiftId: shift.id, expected, counted, difference: counted - expected };
  });
}
