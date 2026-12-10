import { describe, expect, it } from "vitest";
import { scalar } from "../src/core/db/types";
import {
  addMinutes, arriveAppointment, bookAppointment, freeSlots, getAppointment, listAppointments, setAppointmentStatus, updateAppointment,
} from "../src/modules/appointments";
import { addToQueue, backToWaiting, estimateWaits, finishTicket, listQueue, startServing } from "../src/modules/queue";
import { barbershop } from "./support/fixture";

async function rejects(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toMatchObject({ code });
}

describe("queue", () => {
  it("numbers tickets per day and restarts the next morning", async () => {
    const { ctx, clock, cashier } = await barbershop();
    expect((await addToQueue(ctx, cashier, { customerName: "Ali" })).number).toBe(1);
    expect((await addToQueue(ctx, cashier, {})).number).toBe(2);
    clock.advance(24 * 3600_000);
    expect((await addToQueue(ctx, cashier, { customerName: "Yacine" })).number).toBe(1);
    expect((await listQueue(ctx)).map((t) => t.customer_name)).toEqual(["Yacine"]);
  });

  it("serves one customer per barber, then finishes or sends back", async () => {
    const { ctx, cashier, barberA, barberB } = await barbershop();
    const a = await addToQueue(ctx, cashier, { customerName: "A" });
    const b = await addToQueue(ctx, cashier, { customerName: "B" });
    await startServing(ctx, cashier, a.id, barberA);
    await rejects(startServing(ctx, cashier, b.id, barberA), "staff_busy");
    await rejects(startServing(ctx, cashier, a.id, barberB), "ticket_not_waiting");
    await backToWaiting(ctx, cashier, a.id);
    await startServing(ctx, cashier, b.id, barberA);
    await finishTicket(ctx, cashier, b.id);
    await finishTicket(ctx, cashier, a.id, "left");
    await rejects(finishTicket(ctx, cashier, a.id), "ticket_closed");
    expect((await listQueue(ctx, { activeOnly: true })).length).toBe(0);
    expect((await listQueue(ctx)).map((t) => t.status)).toEqual(["left", "done"]);
  });

  it("estimates waiting time from durations and who is free", () => {
    const now = new Date("2026-12-10T10:00:00Z");
    const d = new Map([["cut", 30], ["beard", 15]]);
    const tickets = [
      { id: "s1", status: "serving" as const, staff_id: "A", item_ids: ["cut"], started_at: "2026-12-10T09:50:00Z" }, // A free at 10:20
      { id: "w1", status: "waiting" as const, staff_id: null, item_ids: ["beard"], started_at: null }, // B now
      { id: "w2", status: "waiting" as const, staff_id: null, item_ids: ["cut"], started_at: null }, // B at 10:15
      { id: "w3", status: "waiting" as const, staff_id: "A", item_ids: [], started_at: null }, // A at 10:20
    ];
    const w = estimateWaits(tickets, ["A", "B"], d, now);
    expect(Object.fromEntries(w)).toEqual({ w1: 0, w2: 15, w3: 20 });
  });
});

describe("appointments", () => {
  it("books, refuses an overlap for the same barber, and allows another barber", async () => {
    const { ctx, cashier, barberA, barberB } = await barbershop();
    await bookAppointment(ctx, cashier, { customerName: "Nadir", staffId: barberA, startAt: "2026-12-10T14:00", durationMin: 30 });
    await rejects(bookAppointment(ctx, cashier, { customerName: "X", staffId: barberA, startAt: "2026-12-10T14:15", durationMin: 30 }), "slot_taken");
    await rejects(bookAppointment(ctx, cashier, { customerName: "X", staffId: barberA, startAt: "2026-12-10T13:45", durationMin: 30 }), "slot_taken");
    await bookAppointment(ctx, cashier, { customerName: "Back to back", staffId: barberA, startAt: "2026-12-10T14:30", durationMin: 30 });
    await bookAppointment(ctx, cashier, { customerName: "Other barber", staffId: barberB, startAt: "2026-12-10T14:00", durationMin: 30 });
    expect((await listAppointments(ctx, "2026-12-10")).length).toBe(3);
    expect(await listAppointments(ctx, "2026-12-11")).toEqual([]);
    await rejects(bookAppointment(ctx, cashier, { customerName: "Bad", startAt: "2026-12-10 14:00", durationMin: 30 }), "invalid_date");
  });

  it("frees the slot when cancelled, and can be moved", async () => {
    const { ctx, cashier, barberA } = await barbershop();
    const id = await bookAppointment(ctx, cashier, { customerName: "Nadir", staffId: barberA, startAt: "2026-12-10T14:00", durationMin: 30 });
    const other = await bookAppointment(ctx, cashier, { customerName: "Sofiane", staffId: barberA, startAt: "2026-12-10T15:00", durationMin: 30 });
    await rejects(updateAppointment(ctx, cashier, id, { customerName: "Nadir", staffId: barberA, startAt: "2026-12-10T15:10", durationMin: 30 }), "slot_taken");
    await setAppointmentStatus(ctx, cashier, other, "cancelled");
    await updateAppointment(ctx, cashier, id, { customerName: "Nadir", staffId: barberA, startAt: "2026-12-10T15:10", durationMin: 30 });
    expect((await getAppointment(ctx.db, id))?.start_at).toBe("2026-12-10T15:10");
    expect((await listAppointments(ctx, "2026-12-10", { includeCancelled: true })).length).toBe(2);
  });

  it("joins the queue on arrival and closes with its ticket", async () => {
    const { ctx, db, cashier, barberA, byFr } = await barbershop();
    const cut = byFr("Coupe homme");
    const id = await bookAppointment(ctx, cashier, { customerName: "Nadir", staffId: barberA, startAt: "2026-12-09T10:30", durationMin: 30, itemIds: [cut.id] });
    const ticket = (await arriveAppointment(ctx, cashier, id, { toQueue: true }))!;
    expect(ticket).toMatchObject({ customer_name: "Nadir", staff_id: barberA, item_ids: [cut.id], appointment_id: id });
    await rejects(arriveAppointment(ctx, cashier, id, { toQueue: true }), "appointment_closed");
    await startServing(ctx, cashier, ticket.id, barberA);
    await finishTicket(ctx, cashier, ticket.id);
    expect(await scalar(db, "SELECT status FROM appointment WHERE id = ?", [id])).toBe("done");
  });

  it("only staff with the right can book", async () => {
    const { ctx, barberA } = await barbershop();
    await rejects(bookAppointment(ctx, { id: barberA, role: "staff" }, { customerName: "X", startAt: "2026-12-10T10:00", durationMin: 30 }), "forbidden");
  });

  it("lists free slots and does local time arithmetic", () => {
    expect(addMinutes("2026-12-10T23:45", 30)).toBe("2026-12-11T00:15");
    const booked = [{ start_at: "2026-12-10T09:30", duration_min: 30, staff_id: "A", status: "booked" as const }];
    expect(freeSlots(booked, "A", "2026-12-10", 30, 9 * 60, 11 * 60, 30)).toEqual(["2026-12-10T09:00", "2026-12-10T10:00", "2026-12-10T10:30"]);
    expect(freeSlots(booked, "B", "2026-12-10", 30, 9 * 60, 10 * 60, 30)).toEqual(["2026-12-10T09:00", "2026-12-10T09:30"]);
  });
});
