import "../src/modules"; // first: the inventory module and its reorder list import each other
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { saveItem } from "../src/core/catalog";
import { customerBalance, listCustomers, saveCustomer, totalDebt } from "../src/core/customers";
import { scalar, type Db } from "../src/core/db/types";
import { setModuleEnabled } from "../src/core/modules";
import { profitByItem, profitSummary } from "../src/core/profit";
import { periodReport } from "../src/core/reports";
import { createSale, getSale, listSales, refundSale, voidSale } from "../src/core/sales";
import { openShift } from "../src/core/shifts";
import { arriveAppointment, bookAppointment } from "../src/modules/appointments";
import { activeKitchenOrders, sendToKitchen } from "../src/modules/kitchen";
import { createPreorder, getPreorder, markPreorderPickedUp } from "../src/modules/preorders";
import { applyPromotions, type EngineLine, type Promo } from "../src/modules/promotions/engine";
import { getQuote, markQuoteConverted, saveQuote } from "../src/modules/quotes";
import { addToQueue, listQueue, startServing } from "../src/modules/queue";
import { createRepair, getRepair, listRepairs, markRepairDelivered, setRepairLines } from "../src/modules/repairs";
import { reorderSuggestions } from "../src/modules/inventory/reorder";
import { barbershop } from "./support/fixture";

const DAY = 24 * 3600_000;

async function shop(...modules: string[]) {
  const f = await barbershop();
  for (const m of modules) await setModuleEnabled(f.db, m, true, new Date().toISOString());
  await openShift(f.ctx, f.owner, 0);
  const product = (name: string, price: number) => saveItem(f.ctx, f.owner, { category_id: null, name_ar: name, name_fr: name, kind: "product", price });
  return { ...f, product };
}

describe("refunds of a rounded ticket", () => {
  it("never gives back more than was paid, and the last line can still be refunded", async () => {
    const { ctx, db, owner, product } = await shop();
    await db.execute("UPDATE shop SET rounding_step = 5");
    const a = await product("A", 11);
    const b = await product("B", 1);
    const s = await createSale(ctx, owner, { lines: [{ itemId: a, qty: 1 }, { itemId: b, qty: 1 }], payments: [{ method: "cash", amount: 10 }] });
    const lines = (await getSale(ctx, s.id))!.lines;
    const r1 = await refundSale(ctx, owner, { saleId: s.id, lines: [{ saleLineId: lines[0]!.id, qty: 1 }], method: "cash", reason: "x" });
    expect(r1.total).toBe(-10);
    const r2 = await refundSale(ctx, owner, { saleId: s.id, method: "cash", reason: "x" });
    expect(r2.total).toBe(0);
    expect((await getSale(ctx, s.id))!.status).toBe("refunded");
    expect(await scalar(db, "SELECT SUM(total) FROM sale")).toBe(0);
  });
});

describe("queue left open overnight", () => {
  it("lets the barber take a customer the next morning", async () => {
    const { ctx, clock, cashier, barberA } = await barbershop();
    const old = await addToQueue(ctx, cashier, { customerName: "Yesterday" });
    await startServing(ctx, cashier, old.id, barberA);
    clock.advance(DAY);
    const t = await addToQueue(ctx, cashier, { customerName: "Today" });
    expect((await startServing(ctx, cashier, t.id, barberA)).status).toBe("serving");
    expect(await scalar(ctx.db, "SELECT status FROM queue_ticket WHERE id = ?", [old.id])).toBe("done");
    expect(await listQueue(ctx)).toHaveLength(1);
  });
});

describe("kitchen orders never marked served", () => {
  it("do not hide the new ones", async () => {
    const { ctx, clock, owner, items } = await shop("kitchen");
    const line = { itemId: items[0]!.id, name_fr: "X", name_ar: "X", qty: 1 };
    for (let i = 0; i < 205; i++) await sendToKitchen(ctx, owner, { lines: [line] });
    clock.advance(3 * DAY);
    const fresh = await sendToKitchen(ctx, owner, { lines: [line] });
    expect((await activeKitchenOrders(ctx)).map((o) => o.id)).toEqual([fresh.id]);
  });
});

describe("appointments", () => {
  it("a double click on « arrived » gives one queue ticket", async () => {
    const { ctx, cashier, barberA } = await barbershop();
    await bookAppointment(ctx, cashier, { customerName: "Nadir", staffId: barberA, startAt: "2026-12-09T14:00", durationMin: 30 });
    const id = (await scalar<string>(ctx.db, "SELECT id FROM appointment"))!;
    const both = await Promise.allSettled([arriveAppointment(ctx, cashier, id, { toQueue: true }), arriveAppointment(ctx, cashier, id, { toQueue: true })]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await listQueue(ctx)).toHaveLength(1);
  });
});

describe("cancelling the ticket of a repair, a pre-order or a quote", () => {
  const cancel = (f: Awaited<ReturnType<typeof shop>>, id: string) => voidSale(f.ctx, f.owner, id, "mistake");

  it("puts the repair back to ready, so it can be charged again", async () => {
    const f = await shop("repairs");
    const part = await f.product("Part", 500);
    const r = await createRepair(f.ctx, f.owner, { customerName: "K", customerPhone: "0555000000", device: "D", problem: "P", deposit: 200 });
    await setRepairLines(f.ctx, f.owner, r.id, [{ itemId: part, qty: 1, price: 500 }]);
    const customerId = (await getRepair(f.ctx, r.id))!.customer_id;
    const sell = async () => {
      const s = await createSale(f.ctx, f.owner, { lines: [{ itemId: part, qty: 1 }], customerId, payments: [{ method: "credit", amount: 200 }, { method: "cash", amount: 300 }] });
      await markRepairDelivered(f.ctx, f.owner, r.id, s.id);
      return s;
    };
    await cancel(f, (await sell()).id);
    expect(await getRepair(f.ctx, r.id)).toMatchObject({ status: "ready", sale_id: null, sale_number: null });
    expect(await listRepairs(f.ctx, { open: true })).toHaveLength(1);
    expect(await customerBalance(f.db, customerId)).toBe(-200);
    await sell();
    expect(await getRepair(f.ctx, r.id)).toMatchObject({ status: "delivered" });
  });

  it("puts the pre-order back to ready", async () => {
    const f = await shop("preorders");
    const cake = await f.product("Cake", 500);
    const { id: pid } = await createPreorder(f.ctx, f.owner, { customerName: "K", customerPhone: "0555000000", pickupOn: "2026-12-12", lines: [{ itemId: cake, qty: 1, unitPrice: 500 }] });
    const customerId = (await getPreorder(f.ctx, pid))!.customer_id;
    const s = await createSale(f.ctx, f.owner, { lines: [{ itemId: cake, qty: 1 }], customerId, payments: [{ method: "cash", amount: 500 }] });
    await markPreorderPickedUp(f.ctx, f.owner, pid, s.id);
    await cancel(f, s.id);
    expect(await getPreorder(f.ctx, pid)).toMatchObject({ status: "ready", sale_number: null });
  });

  it("opens the quote again", async () => {
    const f = await shop("quotes");
    const it1 = await f.product("Tile", 500);
    const { id: qid } = await saveQuote(f.ctx, f.owner, { kind: "quote", clientName: "K", lines: [{ itemId: it1, qty: 1, unitPrice: 500, name_fr: "Tile", name_ar: "Tile" }] });
    const s = await createSale(f.ctx, f.owner, { lines: [{ itemId: it1, qty: 1 }], payments: [{ method: "cash", amount: 500 }] });
    await markQuoteConverted(f.ctx, f.owner, qid, s.id);
    await cancel(f, s.id);
    expect(await getQuote(f.ctx, qid)).toMatchObject({ status: "open", sale_id: null });
  });
});

describe("a shop with more than 500 customers", () => {
  it("adds up everybody's debt and can list them all", async () => {
    const { ctx, db, owner } = await barbershop();
    const now = new Date().toISOString();
    for (let i = 0; i < 620; i++) {
      const id = await saveCustomer(ctx, owner, { name: `C${i}` });
      await db.execute("INSERT INTO customer_ledger (id, customer_id, kind, amount, staff_id, created_at) VALUES (?, ?, 'adjustment', ?, ?, ?)", [`l${i}`, id, i === 0 ? -50 : 10, owner.id, now]);
    }
    expect(await totalDebt(ctx)).toBe(6190);
    expect(await listCustomers(ctx)).toHaveLength(500);
    expect(await listCustomers(ctx, { limit: 10_000 })).toHaveLength(620);
  });
});

describe("a cart with a huge quantity typed by mistake", () => {
  it("still works out the offers at once", () => {
    const base = { name_fr: "x", name_ar: "x", code: null, active: 1, starts_on: null, ends_on: null, max_uses: null };
    const promos = [
      { ...base, id: "menu", kind: "bundle", rule: { price: 150, groups: [{ items: ["a"] }, { items: ["b"] }] } },
      { ...base, id: "3for2", kind: "bxgy", rule: { items: ["a"], buy: 2, get: 1 } },
      { ...base, id: "ten", kind: "percent", rule: { value: 10 } },
    ] as unknown as Promo[];
    const line = (index: number, itemId: string, qty: number) => ({ index, itemId, categoryId: null, qty, unitPrice: 100, weighed: false, manual: false });
    const hits = applyPromotions(promos, [line(0, "a", 6_130_000_000_000), line(1, "b", 10)] as EngineLine[], { now: new Date() });
    const sum = (id: string) => hits.filter((h) => h.promoId === id).reduce((n, h) => n + h.amount, 0);
    expect(sum("menu")).toBe(10 * 50);
    expect(sum("3for2")).toBe(Math.floor((6_130_000_000_000 - 10) / 3) * 100);
  });
});

describe("speed of a shop with years of sales", () => {
  it("never reads a whole ledger to sell, refund, cancel or show profits", async () => {
    const f = await shop("inventory", "suppliers", "expiry", "promotions", "loyalty");
    const seen = new Set<string>();
    const spy = (d: Db): Db => ({
      select: (s, p) => (seen.add(s), d.select(s, p)), execute: (s, p) => (seen.add(s), d.execute(s, p)),
      executeBatch: (s) => d.executeBatch(s), transaction: (fn) => d.transaction((tx) => fn(spy(tx))),
    });
    const ctx = { ...f.ctx, db: spy(f.db) };
    const a = await f.product("A", 100);
    const cid = await saveCustomer(ctx, f.owner, { name: "K", phone: "0555000000" });
    const sell = () => createSale(ctx, f.owner, { lines: [{ itemId: a, qty: 1 }], customerId: cid, payments: [{ method: "credit", amount: 100 }] });
    await refundSale(ctx, f.owner, { saleId: (await sell()).id, method: "credit", reason: "x" });
    await voidSale(ctx, f.owner, (await sell()).id, "x");
    await listSales(ctx, {});
    await profitSummary(ctx.db, "2026-12-01", "2026-12-31");
    await profitByItem(ctx.db, "2026-12-01", "2026-12-31");
    await reorderSuggestions(ctx);
    const slow: string[] = [];
    for (const sql of seen) {
      if (!/^\s*(SELECT|WITH)/i.test(sql)) continue;
      const plan = await f.db.select<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, Array((sql.match(/\?/g) ?? []).length).fill("x"));
      for (const { detail } of plan) {
        if (/^SCAN (s|l|rl|d|m|p|pl|sale|sale_line|sale_discount|payment|stock_movement|stock_lot_move|customer_ledger|loyalty_ledger|purchase_line)\b(?! USING)/.test(detail)) slow.push(`${detail}: ${sql.trim().slice(0, 120)}`);
      }
    }
    expect(slow).toEqual([]);
  });
});

describe("reports in Algerian time", () => {
  const tz = process.env.TZ;
  beforeAll(() => { process.env.TZ = "Africa/Algiers"; });
  afterAll(() => { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; });

  it("counts a kridi given just after midnight on the right day", async () => {
    const { ctx, clock, owner } = await barbershop();
    clock.t = new Date("2026-12-09T23:30:00Z"); // 00:30 on the 10th in Algiers
    await openShift(ctx, owner, 0);
    const cid = await saveCustomer(ctx, owner, { name: "K", phone: "0555000000" });
    const item = await saveItem(ctx, owner, { category_id: null, name_ar: "G", name_fr: "Gel", kind: "product", price: 300 });
    await createSale(ctx, owner, { lines: [{ itemId: item, qty: 1 }], customerId: cid, payments: [{ method: "credit", amount: 300 }] });
    const r = await periodReport(ctx, "2026-12-10", "2026-12-10");
    expect(r.summary.saleCount).toBe(1);
    expect(r.credit).toMatchObject({ creditGiven: 300 });
    expect((await periodReport(ctx, "2026-12-09", "2026-12-09")).credit).toMatchObject({ creditGiven: 0 });
  });
});
