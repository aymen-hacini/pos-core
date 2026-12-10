/**
 * Appointments (barbershops, salons, repair shops, any shop that books time).
 *
 * Times are the shop's local wall-clock time ("2026-12-10T14:30"), because a
 * booking at 14:30 must stay at 14:30 whatever the PC's time zone says.
 * A staff member cannot have two bookings that overlap. When the customer
 * arrives, the booking joins the queue (if the queue module is on) with its
 * barber, and follows its ticket to done.
 */
import type { PosContext } from "../../core/context";
import type { Db } from "../../core/db/types";
import { one } from "../../core/db/types";
import type { ModuleManifest } from "../../core/modules";
import { requirePermission, type Actor } from "../../core/permissions";
import { assert, assertInt, isoNow, newId } from "../../core/util";
import { addToQueue, type QueueTicket } from "../queue";

export const APPOINTMENTS_KEY = "appointments";
export const APPOINTMENTS_MANAGE = "appointments.manage";

const SCHEMA = /* sql */ `
CREATE TABLE appointment (
  id TEXT PRIMARY KEY,
  customer_id TEXT REFERENCES customer(id),
  customer_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  staff_id TEXT REFERENCES staff(id),
  start_at TEXT NOT NULL CHECK (start_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]'),
  duration_min INTEGER NOT NULL CHECK (duration_min BETWEEN 5 AND 720),
  items_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','arrived','done','cancelled','no_show')),
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES staff(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX appointment_start ON appointment(start_at);
CREATE INDEX appointment_staff ON appointment(staff_id, start_at);
`;

export const appointmentsModule: ModuleManifest = {
  key: APPOINTMENTS_KEY,
  migrations: [{ id: "appointments/0001", sql: SCHEMA }],
  permissions: [{ action: APPOINTMENTS_MANAGE, roles: ["manager", "cashier"] }],
};

export type AppointmentStatus = "booked" | "arrived" | "done" | "cancelled" | "no_show";

export interface Appointment {
  id: string;
  customer_id: string | null;
  customer_name: string;
  phone: string;
  staff_id: string | null;
  /** Local time, "YYYY-MM-DDTHH:MM". */
  start_at: string;
  duration_min: number;
  item_ids: string[];
  status: AppointmentStatus;
  note: string;
}

type Row = Omit<Appointment, "item_ids"> & { items_json: string };
const toAppt = ({ items_json, ...r }: Row): Appointment => ({ ...r, item_ids: JSON.parse(items_json) as string[] });

const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** Local "YYYY-MM-DDTHH:MM" for a Date. */
export function localStamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Minutes since midnight of a local stamp. */
export const minuteOfDay = (stamp: string) => Number(stamp.slice(11, 13)) * 60 + Number(stamp.slice(14, 16));

/** Adds minutes to a local stamp (stays in local time, can cross midnight). */
export function addMinutes(stamp: string, min: number): string {
  const d = new Date(Number(stamp.slice(0, 4)), Number(stamp.slice(5, 7)) - 1, Number(stamp.slice(8, 10)), Number(stamp.slice(11, 13)), Number(stamp.slice(14, 16)) + min);
  return localStamp(d);
}

export async function getAppointment(db: Db, id: string): Promise<Appointment | undefined> {
  const r = await one<Row>(db, "SELECT * FROM appointment WHERE id = ?", [id]);
  return r && toAppt(r);
}

/** Bookings on a local day ("YYYY-MM-DD"), cancelled ones left out unless asked. */
export async function listAppointments(ctx: PosContext, day: string, opts: { includeCancelled?: boolean } = {}): Promise<Appointment[]> {
  const rows = await ctx.db.select<Row>(
    `SELECT * FROM appointment WHERE start_at >= ? AND start_at < ? ${opts.includeCancelled ? "" : "AND status <> 'cancelled'"} ORDER BY start_at`,
    [`${day}T00:00`, `${day}T99:99`],
  );
  return rows.map(toAppt);
}

export interface AppointmentInput {
  customerId?: string | null;
  customerName: string;
  phone?: string;
  staffId?: string | null;
  startAt: string;
  durationMin: number;
  itemIds?: string[];
  note?: string;
}

async function assertFree(tx: Db, input: { staffId?: string | null; startAt: string; durationMin: number }, exceptId: string | null) {
  if (!input.staffId) return;
  const end = addMinutes(input.startAt, input.durationMin);
  // Same staff, still active, and [start, end) overlaps. Bookings are under 12 h, so a 1-day window is enough.
  const rows = await tx.select<{ id: string; start_at: string; duration_min: number; customer_name: string }>(
    `SELECT id, start_at, duration_min, customer_name FROM appointment
     WHERE staff_id = ? AND status IN ('booked','arrived') AND id <> ? AND start_at < ? AND start_at >= ?`,
    [input.staffId, exceptId ?? "", end, addMinutes(input.startAt, -720)],
  );
  const clash = rows.find((r) => addMinutes(r.start_at, r.duration_min) > input.startAt);
  assert(!clash, "slot_taken", undefined, clash && { with: clash.customer_name, at: clash.start_at.slice(11) });
}

function validate(input: AppointmentInput) {
  assert(input.customerName.trim(), "name_required");
  assert(LOCAL.test(input.startAt), "invalid_date");
  assertInt(input.durationMin, "invalid_duration");
  assert(input.durationMin >= 5 && input.durationMin <= 720, "invalid_duration");
}

export async function bookAppointment(ctx: PosContext, actor: Actor, input: AppointmentInput): Promise<string> {
  await requirePermission(ctx.db, actor, APPOINTMENTS_MANAGE);
  validate(input);
  const now = isoNow(ctx.clock);
  const id = newId();
  await ctx.db.transaction(async (tx) => {
    await assertFree(tx, input, null);
    await tx.execute(
      `INSERT INTO appointment (id, customer_id, customer_name, phone, staff_id, start_at, duration_min, items_json, note, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.customerId ?? null, input.customerName.trim(), input.phone?.trim() ?? "", input.staffId ?? null, input.startAt, input.durationMin,
        JSON.stringify(input.itemIds ?? []), input.note?.trim() ?? "", actor.id, now, now],
    );
  });
  return id;
}

/** Change time, staff, services or contact of a booking that has not happened yet. */
export async function updateAppointment(ctx: PosContext, actor: Actor, id: string, input: AppointmentInput): Promise<void> {
  await requirePermission(ctx.db, actor, APPOINTMENTS_MANAGE);
  validate(input);
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const a = await getAppointment(tx, id);
    assert(a, "not_found");
    assert(a.status === "booked", "appointment_closed");
    await assertFree(tx, input, id);
    await tx.execute(
      `UPDATE appointment SET customer_id = ?, customer_name = ?, phone = ?, staff_id = ?, start_at = ?, duration_min = ?, items_json = ?, note = ?, updated_at = ? WHERE id = ?`,
      [input.customerId ?? null, input.customerName.trim(), input.phone?.trim() ?? "", input.staffId ?? null, input.startAt, input.durationMin,
        JSON.stringify(input.itemIds ?? []), input.note?.trim() ?? "", now, id],
    );
  });
}

export async function setAppointmentStatus(ctx: PosContext, actor: Actor, id: string, status: "cancelled" | "no_show" | "done"): Promise<void> {
  await requirePermission(ctx.db, actor, APPOINTMENTS_MANAGE);
  const now = isoNow(ctx.clock);
  const res = await ctx.db.execute(
    "UPDATE appointment SET status = ?, updated_at = ? WHERE id = ? AND status IN ('booked','arrived')",
    [status, now, id],
  );
  assert(res.changes === 1, "appointment_closed");
}

/**
 * The customer is here. With the queue on, the booking takes a ticket with its
 * barber and services; the ticket's outcome closes the booking later.
 */
export async function arriveAppointment(ctx: PosContext, actor: Actor, id: string, opts: { toQueue: boolean }): Promise<QueueTicket | null> {
  await requirePermission(ctx.db, actor, APPOINTMENTS_MANAGE);
  const a = await getAppointment(ctx.db, id);
  assert(a, "not_found");
  assert(a.status === "booked", "appointment_closed");
  return ctx.db.transaction(async (tx) => {
    const now = isoNow(ctx.clock);
    await tx.execute("UPDATE appointment SET status = 'arrived', updated_at = ? WHERE id = ?", [now, id]);
    if (!opts.toQueue) return null;
    return addToQueue({ ...ctx, db: tx }, actor, {
      customerId: a.customer_id, customerName: a.customer_name, phone: a.phone, staffId: a.staff_id, itemIds: a.item_ids, appointmentId: a.id,
    });
  });
}

/** Free slots of `durationMin` for a staff member on a day, every `step` minutes between open and close. */
export function freeSlots(booked: Pick<Appointment, "start_at" | "duration_min" | "staff_id" | "status">[], staffId: string | null, day: string, durationMin: number, open = 9 * 60, close = 20 * 60, step = 15): string[] {
  const mine = booked.filter((b) => (b.status === "booked" || b.status === "arrived") && (!staffId || b.staff_id === staffId));
  const out: string[] = [];
  for (let m = open; m + durationMin <= close; m += step) {
    const s = `${day}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    const end = addMinutes(s, durationMin);
    if (!mine.some((b) => b.start_at < end && addMinutes(b.start_at, b.duration_min) > s)) out.push(s);
  }
  return out;
}
