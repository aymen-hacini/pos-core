/**
 * Walk-in queue (barbershops, salons, repair counters, any shop where people wait).
 *
 * Each walk-in gets a numbered ticket for the day (1, 2, 3 ... from zero every
 * morning). A ticket waits, is served by a staff member, then is done (or the
 * customer left). Waiting times are estimated from service durations.
 *
 * Tickets never touch the sale tables: charging a ticket opens a normal
 * checkout cart with its services and barber already filled in.
 */
import type { PosContext } from "../../core/context";
import type { Db } from "../../core/db/types";
import { one, scalar } from "../../core/db/types";
import type { ModuleManifest } from "../../core/modules";
import { ACTIONS, requirePermission, type Actor } from "../../core/permissions";
import { assert, isoNow, localDate, newId } from "../../core/util";

export const QUEUE_KEY = "queue";

const SCHEMA = /* sql */ `
CREATE TABLE queue_ticket (
  id TEXT PRIMARY KEY,
  business_date TEXT NOT NULL,
  number INTEGER NOT NULL CHECK (number > 0),
  customer_id TEXT REFERENCES customer(id),
  customer_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  -- While waiting: the staff member asked for (NULL = first available). While serving: who serves.
  staff_id TEXT REFERENCES staff(id),
  items_json TEXT NOT NULL DEFAULT '[]',
  appointment_id TEXT,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','serving','done','left')),
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES staff(id),
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  CHECK (status <> 'serving' OR (staff_id IS NOT NULL AND started_at IS NOT NULL)),
  CHECK (status NOT IN ('done','left') OR finished_at IS NOT NULL),
  UNIQUE (business_date, number)
);
CREATE INDEX queue_ticket_status ON queue_ticket(business_date, status);
CREATE UNIQUE INDEX queue_one_serving_per_staff ON queue_ticket(staff_id) WHERE status = 'serving';
`;

export const queueModule: ModuleManifest = {
  key: QUEUE_KEY,
  migrations: [{ id: "queue/0001", sql: SCHEMA }],
};

export type TicketStatus = "waiting" | "serving" | "done" | "left";

export interface QueueTicket {
  id: string;
  business_date: string;
  number: number;
  customer_id: string | null;
  customer_name: string;
  phone: string;
  staff_id: string | null;
  item_ids: string[];
  appointment_id: string | null;
  status: TicketStatus;
  note: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

type Row = Omit<QueueTicket, "item_ids"> & { items_json: string };
const toTicket = ({ items_json, ...r }: Row): QueueTicket => ({ ...r, item_ids: JSON.parse(items_json) as string[] });

export async function getTicket(db: Db, id: string): Promise<QueueTicket | undefined> {
  const r = await one<Row>(db, "SELECT * FROM queue_ticket WHERE id = ?", [id]);
  return r && toTicket(r);
}

/** Today's tickets. active = waiting and serving only. */
export async function listQueue(ctx: PosContext, opts: { date?: string; activeOnly?: boolean } = {}): Promise<QueueTicket[]> {
  const date = opts.date ?? localDate(ctx.clock.now());
  const rows = await ctx.db.select<Row>(
    `SELECT * FROM queue_ticket WHERE business_date = ? ${opts.activeOnly ? "AND status IN ('waiting','serving')" : ""}
     ORDER BY CASE status WHEN 'serving' THEN 0 WHEN 'waiting' THEN 1 ELSE 2 END, number`,
    [date],
  );
  return rows.map(toTicket);
}

export interface TicketInput {
  customerId?: string | null;
  customerName?: string;
  phone?: string;
  staffId?: string | null;
  itemIds?: string[];
  appointmentId?: string | null;
  note?: string;
}

/** A walk-in takes a number. */
export async function addToQueue(ctx: PosContext, actor: Actor, input: TicketInput): Promise<QueueTicket> {
  await requirePermission(ctx.db, actor, ACTIONS.saleCreate);
  const now = ctx.clock.now();
  const date = localDate(now);
  const id = newId();
  await ctx.db.transaction(async (tx) => {
    const number = (await scalar<number>(tx, "SELECT COALESCE(MAX(number), 0) + 1 FROM queue_ticket WHERE business_date = ?", [date]))!;
    await tx.execute(
      `INSERT INTO queue_ticket (id, business_date, number, customer_id, customer_name, phone, staff_id, items_json, appointment_id, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, date, number, input.customerId ?? null, input.customerName?.trim() ?? "", input.phone?.trim() ?? "", input.staffId ?? null,
        JSON.stringify(input.itemIds ?? []), input.appointmentId ?? null, input.note?.trim() ?? "", actor.id, now.toISOString()],
    );
  });
  return (await getTicket(ctx.db, id))!;
}

/** A staff member takes this customer. One customer at a time per staff member. */
export async function startServing(ctx: PosContext, actor: Actor, id: string, staffId: string): Promise<QueueTicket> {
  await requirePermission(ctx.db, actor, ACTIONS.saleCreate);
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const t = await getTicket(tx, id);
    assert(t, "not_found");
    assert(t.status === "waiting", "ticket_not_waiting");
    // A ticket nobody closed on an earlier day must not block this barber forever.
    const stale = await tx.select<{ id: string }>("SELECT id FROM queue_ticket WHERE staff_id = ? AND status = 'serving' AND business_date < ?", [staffId, localDate(ctx.clock.now())]);
    for (const s of stale) await closeTicket(tx, s.id, "done", now);
    const busy = await one<{ number: number }>(tx, "SELECT number FROM queue_ticket WHERE staff_id = ? AND status = 'serving'", [staffId]);
    assert(!busy, "staff_busy", undefined, { number: busy?.number });
    await tx.execute("UPDATE queue_ticket SET status = 'serving', staff_id = ?, started_at = ? WHERE id = ?", [staffId, now, id]);
  });
  return (await getTicket(ctx.db, id))!;
}

/** Done (usually right when the ticket is charged) or left without being served. */
export async function finishTicket(ctx: PosContext, actor: Actor, id: string, outcome: "done" | "left" = "done"): Promise<void> {
  await requirePermission(ctx.db, actor, ACTIONS.saleCreate);
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const t = await getTicket(tx, id);
    assert(t, "not_found");
    assert(t.status === "waiting" || t.status === "serving", "ticket_closed");
    await closeTicket(tx, id, outcome, now);
  });
}

async function closeTicket(tx: Db, id: string, outcome: "done" | "left", now: string): Promise<void> {
  await tx.execute("UPDATE queue_ticket SET status = ?, finished_at = ? WHERE id = ?", [outcome, now, id]);
  const t = await getTicket(tx, id);
  // An appointment that came through the queue follows its ticket.
  if (t?.appointment_id) {
    await tx.execute(
      "UPDATE appointment SET status = ?, updated_at = ? WHERE id = ? AND status = 'arrived'",
      [outcome === "done" ? "done" : "no_show", now, t.appointment_id],
    );
  }
}

/** Back to waiting (served by mistake, or the barber was called away). */
export async function backToWaiting(ctx: PosContext, actor: Actor, id: string): Promise<void> {
  await requirePermission(ctx.db, actor, ACTIONS.saleCreate);
  const res = await ctx.db.execute("UPDATE queue_ticket SET status = 'waiting', started_at = NULL WHERE id = ? AND status = 'serving'", [id]);
  assert(res.changes === 1, "ticket_not_serving");
}

// ---- Waiting time -----------------------------------------------------------

export const DEFAULT_SERVICE_MIN = 20;

export function ticketMinutes(itemIds: string[], durations: Map<string, number>): number {
  const sum = itemIds.reduce((s, id) => s + (durations.get(id) || 0), 0);
  return sum || DEFAULT_SERVICE_MIN;
}

/**
 * Minutes until each waiting ticket should start, by simulating the staff:
 * each one is free when their current customer is done; waiting tickets go,
 * in order, to the staff member they asked for or to whoever is free first.
 */
export function estimateWaits(
  tickets: Pick<QueueTicket, "id" | "status" | "staff_id" | "item_ids" | "started_at">[],
  staffIds: string[],
  durations: Map<string, number>,
  now: Date,
): Map<string, number> {
  const t0 = now.getTime();
  const freeAt = new Map<string, number>(staffIds.map((s) => [s, t0]));
  for (const t of tickets) {
    if (t.status !== "serving" || !t.staff_id || !t.started_at) continue;
    const end = Date.parse(t.started_at) + ticketMinutes(t.item_ids, durations) * 60_000;
    freeAt.set(t.staff_id, Math.max(t0, end));
  }
  const out = new Map<string, number>();
  if (!freeAt.size) return out;
  for (const t of tickets) {
    if (t.status !== "waiting") continue;
    let who = t.staff_id && freeAt.has(t.staff_id) ? t.staff_id : null;
    if (!who) for (const [s, at] of freeAt) if (!who || at < freeAt.get(who)!) who = s;
    const start = freeAt.get(who!)!;
    out.set(t.id, Math.round((start - t0) / 60_000));
    freeAt.set(who!, start + ticketMinutes(t.item_ids, durations) * 60_000);
  }
  return out;
}

/** Durations of every service (minutes), for estimates. Empty when the services module never ran. */
export async function serviceDurations(db: Db): Promise<Map<string, number>> {
  const rows = await db.select<{ item_id: string; duration_min: number }>("SELECT item_id, duration_min FROM service_detail").catch(() => []);
  return new Map(rows.map((r) => [r.item_id, r.duration_min]));
}
