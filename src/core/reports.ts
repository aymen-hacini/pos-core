import type { PosContext } from "./context";
import type { Db, SqlValue } from "./db/types";
import { one, scalar } from "./db/types";
import { cashBreakdown, type CashBreakdown, type Shift } from "./shifts";
import { assert } from "./util";

/** Sales that count: completed or (fully) refunded sales, plus refund rows. Voided sales are excluded. */
const COUNTED = "s.status <> 'voided'";

export interface Scope {
  where: string;
  params: SqlValue[];
}

export const scopeShift = (shiftId: string): Scope => ({ where: "s.shift_id = ?", params: [shiftId] });
export const scopeDates = (from: string, to: string): Scope => ({ where: "s.business_date BETWEEN ? AND ?", params: [from, to] });

export interface SalesSummary {
  saleCount: number;
  grossSales: number;
  lineDiscounts: number;
  cartDiscounts: number;
  rounding: number;
  netSales: number;
  refundCount: number;
  refundTotal: number;
  voidCount: number;
  voidTotal: number;
  net: number;
  averageTicket: number;
}

export async function salesSummary(db: Db, scope: Scope): Promise<SalesSummary> {
  const sales = await one<{ n: number; gross: number; line_disc: number; cart_disc: number; rounding: number; net: number }>(
    db,
    `SELECT COUNT(*) AS n,
       COALESCE(SUM((SELECT SUM(qty * unit_price) FROM sale_line WHERE sale_id = s.id)), 0) AS gross,
       COALESCE(SUM((SELECT SUM(discount) FROM sale_line WHERE sale_id = s.id)), 0) AS line_disc,
       COALESCE(SUM(s.discount), 0) AS cart_disc,
       COALESCE(SUM(s.rounding), 0) AS rounding,
       COALESCE(SUM(s.total), 0) AS net
     FROM sale s WHERE ${scope.where} AND s.kind = 'sale' AND ${COUNTED}`,
    scope.params,
  );
  const refunds = await one<{ n: number; total: number }>(
    db,
    `SELECT COUNT(*) AS n, COALESCE(SUM(s.total), 0) AS total FROM sale s WHERE ${scope.where} AND s.kind = 'refund'`,
    scope.params,
  );
  const voids = await one<{ n: number; total: number }>(
    db,
    `SELECT COUNT(*) AS n, COALESCE(SUM(s.total), 0) AS total FROM sale s WHERE ${scope.where} AND s.status = 'voided'`,
    scope.params,
  );
  const s = sales!;
  return {
    saleCount: s.n,
    grossSales: s.gross,
    lineDiscounts: s.line_disc,
    cartDiscounts: s.cart_disc,
    rounding: s.rounding,
    netSales: s.net,
    refundCount: refunds!.n,
    refundTotal: refunds!.total,
    voidCount: voids!.n,
    voidTotal: voids!.total,
    net: s.net + refunds!.total,
    averageTicket: s.n ? Math.round(s.net / s.n) : 0,
  };
}

export interface MethodTotal { method: "cash" | "transfer" | "credit"; amount: number; count: number }

export function byPaymentMethod(db: Db, scope: Scope): Promise<MethodTotal[]> {
  return db.select<MethodTotal>(
    `SELECT p.method, SUM(p.amount) AS amount, COUNT(*) AS count
     FROM payment p JOIN sale s ON s.id = p.sale_id
     WHERE ${scope.where} AND ${COUNTED} GROUP BY p.method ORDER BY amount DESC`,
    scope.params,
  );
}

export interface GroupTotal { key: string | null; label: string | null; qty: number; amount: number }

export function byItem(db: Db, scope: Scope, limit = 50): Promise<GroupTotal[]> {
  return db.select<GroupTotal>(
    `SELECT l.item_id AS key, MAX(l.name_snapshot) AS label, SUM(l.qty) AS qty, SUM(l.line_total) AS amount
     FROM sale_line l JOIN sale s ON s.id = l.sale_id
     WHERE ${scope.where} AND ${COUNTED} GROUP BY l.item_id ORDER BY amount DESC LIMIT ?`,
    [...scope.params, limit],
  );
}

export function byCategory(db: Db, scope: Scope): Promise<GroupTotal[]> {
  return db.select<GroupTotal>(
    `SELECT l.category_id_snapshot AS key,
       COALESCE(MAX(c.name_fr || ' | ' || c.name_ar), NULL) AS label, SUM(l.qty) AS qty, SUM(l.line_total) AS amount
     FROM sale_line l JOIN sale s ON s.id = l.sale_id LEFT JOIN category c ON c.id = l.category_id_snapshot
     WHERE ${scope.where} AND ${COUNTED} GROUP BY l.category_id_snapshot ORDER BY amount DESC`,
    scope.params,
  );
}

/** Line totals per staff member who did the work (barber), not per cashier. */
export function byStaff(db: Db, scope: Scope): Promise<GroupTotal[]> {
  return db.select<GroupTotal>(
    `SELECT l.staff_id AS key, MAX(st.name) AS label, SUM(l.qty) AS qty, SUM(l.line_total) AS amount
     FROM sale_line l JOIN sale s ON s.id = l.sale_id LEFT JOIN staff st ON st.id = l.staff_id
     WHERE ${scope.where} AND ${COUNTED} GROUP BY l.staff_id ORDER BY amount DESC`,
    scope.params,
  );
}

export function byCashier(db: Db, scope: Scope): Promise<GroupTotal[]> {
  return db.select<GroupTotal>(
    `SELECT s.cashier_id AS key, MAX(st.name) AS label, COUNT(*) AS qty, SUM(s.total) AS amount
     FROM sale s JOIN staff st ON st.id = s.cashier_id
     WHERE ${scope.where} AND ${COUNTED} GROUP BY s.cashier_id ORDER BY amount DESC`,
    scope.params,
  );
}

export function byDay(db: Db, from: string, to: string): Promise<{ day: string; count: number; amount: number }[]> {
  return db.select(
    `SELECT s.business_date AS day, SUM(CASE WHEN s.kind = 'sale' THEN 1 ELSE 0 END) AS count, SUM(s.total) AS amount
     FROM sale s WHERE s.business_date BETWEEN ? AND ? AND ${COUNTED} GROUP BY s.business_date ORDER BY s.business_date`,
    [from, to],
  );
}

export interface CreditSummary { creditGiven: number; repaymentsCash: number; repaymentsTransfer: number }

async function creditSummary(db: Db, ledgerWhere: string, params: SqlValue[]): Promise<CreditSummary> {
  const r = await one<{ given: number; cash: number; transfer: number }>(
    db,
    `SELECT
       COALESCE(SUM(CASE WHEN l.kind = 'credit_sale' THEN l.amount END), 0) AS given,
       COALESCE(-SUM(CASE WHEN l.kind = 'repayment' AND l.method = 'cash' THEN l.amount END), 0) AS cash,
       COALESCE(-SUM(CASE WHEN l.kind = 'repayment' AND l.method = 'transfer' THEN l.amount END), 0) AS transfer
     FROM customer_ledger l LEFT JOIN sale s ON s.id = l.sale_id
     WHERE ${ledgerWhere} AND (s.id IS NULL OR ${COUNTED})`,
    params,
  );
  return { creditGiven: r!.given, repaymentsCash: r!.cash, repaymentsTransfer: r!.transfer };
}

export function creditOutstanding(db: Db): Promise<number> {
  return scalar<number>(db, "SELECT COALESCE(SUM(amount), 0) FROM customer_ledger l JOIN customer c ON c.id = l.customer_id WHERE c.deleted_at IS NULL");
}

export interface ZReport {
  shift: Shift & { opened_by_name: string; closed_by_name: string | null; device_name: string; device_code: string };
  summary: SalesSummary;
  payments: MethodTotal[];
  credit: CreditSummary;
  cash: CashBreakdown & { counted: number | null; difference: number | null };
  cashMovements: { kind: "in" | "out"; reason: string; amount: number }[];
  byStaff: GroupTotal[];
  byCategory: GroupTotal[];
  topItems: GroupTotal[];
  extra: Record<string, unknown>;
}

/** End-of-shift Z-report: the drawer must match it to the dinar. */
export async function zReport(ctx: PosContext, shiftId: string): Promise<ZReport> {
  const db = ctx.db;
  const shift = await one<ZReport["shift"]>(
    db,
    `SELECT sh.*, o.name AS opened_by_name, c.name AS closed_by_name, d.name AS device_name, d.code AS device_code
     FROM shift sh JOIN staff o ON o.id = sh.opened_by LEFT JOIN staff c ON c.id = sh.closed_by JOIN device d ON d.id = sh.device_id
     WHERE sh.id = ?`,
    [shiftId],
  );
  assert(shift, "not_found");
  const scope = scopeShift(shiftId);
  const cash = await cashBreakdown(db, shiftId);
  return {
    shift,
    summary: await salesSummary(db, scope),
    payments: await byPaymentMethod(db, scope),
    credit: await creditSummary(db, "l.shift_id = ?", [shiftId]),
    cash: {
      ...cash,
      // A closed shift keeps the expected figure frozen at close time.
      expected: shift.expected_cash ?? cash.expected,
      counted: shift.counted_cash,
      difference: shift.counted_cash === null ? null : shift.counted_cash - (shift.expected_cash ?? cash.expected),
    },
    cashMovements: await db.select("SELECT kind, reason, amount FROM cash_movement WHERE shift_id = ? ORDER BY created_at", [shiftId]),
    byStaff: await byStaff(db, scope),
    byCategory: await byCategory(db, scope),
    topItems: await byItem(db, scope, 10),
    extra: {},
  };
}

export interface PeriodReport {
  from: string;
  to: string;
  summary: SalesSummary;
  payments: MethodTotal[];
  credit: CreditSummary;
  creditOutstanding: number;
  byDay: { day: string; count: number; amount: number }[];
  byItem: GroupTotal[];
  byCategory: GroupTotal[];
  byStaff: GroupTotal[];
  byCashier: GroupTotal[];
}

export async function periodReport(ctx: PosContext, from: string, to: string): Promise<PeriodReport> {
  const db = ctx.db;
  const scope = scopeDates(from, to);
  return {
    from,
    to,
    summary: await salesSummary(db, scope),
    payments: await byPaymentMethod(db, scope),
    credit: await creditSummary(db, "date(l.created_at, 'localtime') BETWEEN ? AND ?", [from, to]),
    creditOutstanding: await creditOutstanding(db),
    byDay: await byDay(db, from, to),
    byItem: await byItem(db, scope, 100),
    byCategory: await byCategory(db, scope),
    byStaff: await byStaff(db, scope),
    byCashier: await byCashier(db, scope),
  };
}
