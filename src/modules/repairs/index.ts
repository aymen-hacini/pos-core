/**
 * Repair tickets (repair workshops, phone shops, electronics, watches, shoes).
 *
 * A device is left at the counter: the ticket records the customer, the
 * device and its serial / IMEI, the problem, what was left with it (charger,
 * case) and an estimate. A deposit can be paid then: it goes on the
 * customer's account as money in their favour (and into the drawer), so at
 * pick-up the checkout takes it off what is left to pay, with no special
 * money path. The ticket moves through statuses with a dated history; the
 * work done (services and parts from the catalogue) is listed on it, and
 * delivering it opens a normal checkout cart with those lines.
 */
import { audit } from "../../core/audit";
import type { PosContext } from "../../core/context";
import type { Db } from "../../core/db/types";
import { one, scalar } from "../../core/db/types";
import type { ModuleManifest } from "../../core/modules";
import { requirePermission, type Actor } from "../../core/permissions";
import { requireOpenShift } from "../../core/shifts";
import { assert, assertInt, isoNow, newId } from "../../core/util";

export const REPAIRS_KEY = "repairs";
export const REPAIRS_MANAGE = "repairs.manage";

export const REPAIR_STATUSES = ["received", "diagnosing", "waiting_parts", "in_progress", "ready", "delivered", "cancelled"] as const;
export type RepairStatus = (typeof REPAIR_STATUSES)[number];
/** Statuses the board shows as columns, in order. */
export const OPEN_STATUSES: RepairStatus[] = ["received", "diagnosing", "waiting_parts", "in_progress", "ready"];

const SCHEMA = /* sql */ `
CREATE TABLE repair_ticket (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE CHECK (number > 0),
  customer_id TEXT NOT NULL REFERENCES customer(id),
  device TEXT NOT NULL CHECK (device <> ''),
  serial TEXT NOT NULL DEFAULT '',
  problem TEXT NOT NULL CHECK (problem <> ''),
  accessories TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  estimate INTEGER CHECK (estimate IS NULL OR estimate >= 0),
  deposit INTEGER NOT NULL DEFAULT 0 CHECK (deposit >= 0),
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','diagnosing','waiting_parts','in_progress','ready','delivered','cancelled')),
  technician_id TEXT REFERENCES staff(id),
  promised_on TEXT,
  sale_id TEXT REFERENCES sale(id),
  created_by TEXT REFERENCES staff(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  closed_at TEXT,
  CHECK (status <> 'delivered' OR closed_at IS NOT NULL),
  CHECK (status <> 'cancelled' OR closed_at IS NOT NULL)
);
CREATE INDEX repair_ticket_status ON repair_ticket(status);
CREATE INDEX repair_ticket_customer ON repair_ticket(customer_id);

-- Work done and parts used, priced; replaced as a whole while the ticket is open.
CREATE TABLE repair_line (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES repair_ticket(id),
  item_id TEXT NOT NULL REFERENCES item(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  price INTEGER NOT NULL CHECK (price >= 0),
  position INTEGER NOT NULL
);
CREATE INDEX repair_line_ticket ON repair_line(ticket_id);

CREATE TABLE repair_event (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES repair_ticket(id),
  status TEXT,
  note TEXT NOT NULL DEFAULT '',
  staff_id TEXT REFERENCES staff(id),
  created_at TEXT NOT NULL
);
CREATE INDEX repair_event_ticket ON repair_event(ticket_id);
CREATE TRIGGER repair_event_append_only_u BEFORE UPDATE ON repair_event BEGIN SELECT RAISE(ABORT, 'repair history is append-only'); END;
CREATE TRIGGER repair_event_append_only_d BEFORE DELETE ON repair_event BEGIN SELECT RAISE(ABORT, 'repair history is append-only'); END;
`;

export const repairsModule: ModuleManifest = {
  key: REPAIRS_KEY,
  migrations: [{ id: "repairs/0001", sql: SCHEMA }],
  permissions: [{ action: REPAIRS_MANAGE, roles: ["manager", "cashier", "staff"] }],
};

export interface RepairTicket {
  id: string;
  number: number;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  device: string;
  serial: string;
  problem: string;
  accessories: string;
  notes: string;
  estimate: number | null;
  deposit: number;
  status: RepairStatus;
  technician_id: string | null;
  technician_name: string | null;
  promised_on: string | null;
  sale_id: string | null;
  sale_number: string | null;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  /** Sum of the lines. */
  total: number;
}

export interface RepairLine { id: string; item_id: string; name_ar: string; name_fr: string; kind: "product" | "service"; qty: number; price: number }
export interface RepairEvent { id: string; status: RepairStatus | null; note: string; staff_name: string | null; created_at: string }
export interface RepairDetail extends RepairTicket { lines: RepairLine[]; events: RepairEvent[] }

export interface NewRepair {
  /** An existing customer, or a name and phone (found by phone, else created). */
  customerId?: string | null;
  customerName?: string;
  customerPhone?: string;
  device: string;
  serial?: string;
  problem: string;
  accessories?: string;
  notes?: string;
  estimate?: number | null;
  deposit?: number;
  depositMethod?: "cash" | "transfer";
  technicianId?: string | null;
  promisedOn?: string | null;
}

const SELECT = `SELECT t.*, c.name AS customer_name, c.phone AS customer_phone, st.name AS technician_name, s.number AS sale_number,
    COALESCE((SELECT SUM(qty * price) FROM repair_line l WHERE l.ticket_id = t.id), 0) AS total
  FROM repair_ticket t JOIN customer c ON c.id = t.customer_id
  LEFT JOIN staff st ON st.id = t.technician_id LEFT JOIN sale s ON s.id = t.sale_id`;

const trimTo = (s: string | undefined, n: number) => (s ?? "").trim().slice(0, n);
const validDay = (d: string | null | undefined) => !d || /^\d{4}-\d{2}-\d{2}$/.test(d);

async function checkTechnician(db: Db, id: string | null | undefined) {
  if (!id) return;
  assert(await one(db, "SELECT id FROM staff WHERE id = ? AND active = 1 AND deleted_at IS NULL", [id]), "staff_unavailable");
}

async function event(db: Db, ticketId: string, status: RepairStatus | null, note: string, staffId: string, now: string) {
  await db.execute("INSERT INTO repair_event (id, ticket_id, status, note, staff_id, created_at) VALUES (?, ?, ?, ?, ?, ?)", [newId(), ticketId, status, note, staffId, now]);
}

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

export async function createRepair(ctx: PosContext, actor: Actor, input: NewRepair): Promise<{ id: string; number: number }> {
  await requirePermission(ctx.db, actor, REPAIRS_MANAGE);
  const device = trimTo(input.device, 80);
  const problem = trimTo(input.problem, 500);
  assert(device, "device_required");
  assert(problem, "problem_required");
  if (input.estimate != null) { assertInt(input.estimate); assert(input.estimate >= 0, "invalid_amount"); }
  const deposit = input.deposit ?? 0;
  assertInt(deposit);
  assert(deposit >= 0, "invalid_amount");
  assert(validDay(input.promisedOn), "invalid_date");
  const now = isoNow(ctx.clock);
  const id = newId();
  return ctx.db.transaction(async (tx) => {
    await checkTechnician(tx, input.technicianId);
    let customerId = input.customerId ?? null;
    if (customerId) assert(await one(tx, "SELECT id FROM customer WHERE id = ? AND deleted_at IS NULL", [customerId]), "customer_not_found");
    else customerId = await findOrCreateCustomer(tx, input.customerName ?? "", input.customerPhone ?? "", now);
    const number = (await scalar<number>(tx, "SELECT COALESCE(MAX(number), 0) FROM repair_ticket")) + 1;
    await tx.execute(
      `INSERT INTO repair_ticket (id, number, customer_id, device, serial, problem, accessories, notes, estimate, deposit, status, technician_id, promised_on, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'received', ?, ?, ?, ?, ?)`,
      [id, number, customerId, device, trimTo(input.serial, 40).toUpperCase(), problem, trimTo(input.accessories, 200), trimTo(input.notes, 500), input.estimate ?? null, deposit,
        input.technicianId ?? null, input.promisedOn || null, actor.id, now, now],
    );
    if (deposit > 0) await takeDeposit({ ...ctx, db: tx }, { customerId, amount: deposit, method: input.depositMethod ?? "cash", note: `repair #${number}`, staffId: actor.id, now });
    await event(tx, id, "received", "", actor.id, now);
    await audit(tx, { staffId: actor.id, action: "repair.create", entity: "repair_ticket", entityId: id, after: { number, device, deposit }, now });
    return { id, number };
  });
}

export function listRepairs(ctx: PosContext, opts: { open?: boolean; search?: string; limit?: number } = {}): Promise<RepairTicket[]> {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (opts.open) where.push("t.status NOT IN ('delivered','cancelled')");
  const q = opts.search?.trim();
  if (q) {
    where.push("(CAST(t.number AS TEXT) = ? OR c.name LIKE ? OR c.phone LIKE ? OR t.device LIKE ? OR t.serial LIKE ?)");
    params.push(q.replace(/^#/, ""), `%${q}%`, `%${q.replace(/\s/g, "")}%`, `%${q}%`, `%${q.toUpperCase()}%`);
  }
  params.push(opts.limit ?? 300);
  return ctx.db.select<RepairTicket>(`${SELECT} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY t.number DESC LIMIT ?`, params);
}

export async function getRepair(ctx: PosContext, id: string): Promise<RepairDetail | undefined> {
  const t = await one<RepairTicket>(ctx.db, `${SELECT} WHERE t.id = ?`, [id]);
  if (!t) return undefined;
  const lines = await ctx.db.select<RepairLine>(
    "SELECT l.id, l.item_id, i.name_ar, i.name_fr, i.kind, l.qty, l.price FROM repair_line l JOIN item i ON i.id = l.item_id WHERE l.ticket_id = ? ORDER BY l.position",
    [id],
  );
  const events = await ctx.db.select<RepairEvent>(
    "SELECT e.id, e.status, e.note, st.name AS staff_name, e.created_at FROM repair_event e LEFT JOIN staff st ON st.id = e.staff_id WHERE e.ticket_id = ? ORDER BY e.created_at, e.rowid",
    [id],
  );
  return { ...t, lines, events };
}

async function openTicket(db: Db, id: string) {
  const t = await one<{ status: RepairStatus; number: number; customer_id: string; deposit: number }>(db, "SELECT status, number, customer_id, deposit FROM repair_ticket WHERE id = ?", [id]);
  assert(t, "not_found");
  assert(t.status !== "delivered" && t.status !== "cancelled", "repair_closed");
  return t;
}

/** Moves a ticket along (received → diagnosing → … → ready). Delivery and cancelling have their own calls. */
export async function setRepairStatus(ctx: PosContext, actor: Actor, id: string, status: RepairStatus, note = ""): Promise<void> {
  await requirePermission(ctx.db, actor, REPAIRS_MANAGE);
  assert(OPEN_STATUSES.includes(status), "invalid_status");
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const t = await openTicket(tx, id);
    if (t.status === status && !note.trim()) return;
    await tx.execute("UPDATE repair_ticket SET status = ?, updated_at = ? WHERE id = ?", [status, now, id]);
    await event(tx, id, t.status === status ? null : status, trimTo(note, 500), actor.id, now);
  });
}

export async function addRepairNote(ctx: PosContext, actor: Actor, id: string, note: string): Promise<void> {
  await requirePermission(ctx.db, actor, REPAIRS_MANAGE);
  assert(note.trim(), "note_required");
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    await one(tx, "SELECT id FROM repair_ticket WHERE id = ?", [id]).then((r) => assert(r, "not_found"));
    await event(tx, id, null, trimTo(note, 500), actor.id, now);
    await tx.execute("UPDATE repair_ticket SET updated_at = ? WHERE id = ?", [now, id]);
  });
}

/** Edits the ticket's details while it is open. */
export async function updateRepair(ctx: PosContext, actor: Actor, id: string, patch: Partial<Pick<NewRepair, "device" | "serial" | "problem" | "accessories" | "notes" | "estimate" | "technicianId" | "promisedOn">>): Promise<void> {
  await requirePermission(ctx.db, actor, REPAIRS_MANAGE);
  if (patch.estimate != null) { assertInt(patch.estimate); assert(patch.estimate >= 0, "invalid_amount"); }
  assert(validDay(patch.promisedOn), "invalid_date");
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    await openTicket(tx, id);
    await checkTechnician(tx, patch.technicianId);
    const sets: string[] = [];
    const params: (string | number | null)[] = [];
    const put = (col: string, v: string | number | null) => { sets.push(`${col} = ?`); params.push(v); };
    if (patch.device !== undefined) { const d = trimTo(patch.device, 80); assert(d, "device_required"); put("device", d); }
    if (patch.problem !== undefined) { const p = trimTo(patch.problem, 500); assert(p, "problem_required"); put("problem", p); }
    if (patch.serial !== undefined) put("serial", trimTo(patch.serial, 40).toUpperCase());
    if (patch.accessories !== undefined) put("accessories", trimTo(patch.accessories, 200));
    if (patch.notes !== undefined) put("notes", trimTo(patch.notes, 500));
    if (patch.estimate !== undefined) put("estimate", patch.estimate);
    if (patch.technicianId !== undefined) put("technician_id", patch.technicianId || null);
    if (patch.promisedOn !== undefined) put("promised_on", patch.promisedOn || null);
    if (!sets.length) return;
    put("updated_at", now);
    params.push(id);
    await tx.execute(`UPDATE repair_ticket SET ${sets.join(", ")} WHERE id = ?`, params);
  });
}

/** Replaces the work and parts listed on the ticket. */
export async function setRepairLines(ctx: PosContext, actor: Actor, id: string, lines: { itemId: string; qty: number; price: number }[]): Promise<void> {
  await requirePermission(ctx.db, actor, REPAIRS_MANAGE);
  assert(lines.length <= 50, "too_many_lines");
  for (const l of lines) {
    assertInt(l.qty, "invalid_qty");
    assert(l.qty > 0, "invalid_qty");
    assertInt(l.price);
    assert(l.price >= 0, "invalid_amount");
  }
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    await openTicket(tx, id);
    await tx.execute("DELETE FROM repair_line WHERE ticket_id = ?", [id]);
    let pos = 0;
    for (const l of lines) {
      assert(await one(tx, "SELECT id FROM item WHERE id = ? AND deleted_at IS NULL", [l.itemId]), "item_unavailable");
      await tx.execute("INSERT INTO repair_line (id, ticket_id, item_id, qty, price, position) VALUES (?, ?, ?, ?, ?, ?)", [newId(), id, l.itemId, l.qty, l.price, pos++]);
    }
    await tx.execute("UPDATE repair_ticket SET updated_at = ? WHERE id = ?", [now, id]);
  });
}

/**
 * Closes a ticket once its sale is paid. The deposit was already on the
 * customer's account; the sale used it (credit payment), so nothing else moves.
 */
export async function markRepairDelivered(ctx: PosContext, actor: Actor, id: string, saleId: string): Promise<void> {
  await requirePermission(ctx.db, actor, REPAIRS_MANAGE);
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const t = await openTicket(tx, id);
    const sale = await one<{ customer_id: string | null; kind: string; status: string }>(tx, "SELECT customer_id, kind, status FROM sale WHERE id = ?", [saleId]);
    assert(sale && sale.kind === "sale" && sale.status === "completed", "not_found");
    assert(sale.customer_id === t.customer_id, "repair_customer_mismatch");
    await tx.execute("UPDATE repair_ticket SET status = 'delivered', sale_id = ?, closed_at = ?, updated_at = ? WHERE id = ?", [saleId, now, now, id]);
    await event(tx, id, "delivered", "", actor.id, now);
  });
}

/** Cancels a ticket (customer took the device back unrepaired). The deposit can be given back in cash. */
export async function cancelRepair(ctx: PosContext, actor: Actor, id: string, input: { reason: string; returnDeposit: boolean }): Promise<void> {
  await requirePermission(ctx.db, actor, REPAIRS_MANAGE);
  assert(input.reason.trim(), "reason_required");
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const t = await openTicket(tx, id);
    if (input.returnDeposit && t.deposit > 0) {
      await returnDeposit({ ...ctx, db: tx }, { customerId: t.customer_id, amount: t.deposit, note: `repair #${t.number}`, staffId: actor.id, now });
    }
    await tx.execute("UPDATE repair_ticket SET status = 'cancelled', closed_at = ?, updated_at = ? WHERE id = ?", [now, now, id]);
    await event(tx, id, "cancelled", trimTo(input.reason, 500), actor.id, now);
    await audit(tx, { staffId: actor.id, action: "repair.cancel", entity: "repair_ticket", entityId: id, after: { reason: input.reason, returnDeposit: input.returnDeposit }, now });
  });
}
