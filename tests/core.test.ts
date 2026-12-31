import { describe, expect, it } from "vitest";
import { migrate } from "../src/core/db/migrate";
import { scalar } from "../src/core/db/types";
import { quickCashOptions, roundingAdjustment, formatDzd } from "../src/core/money";
import { saveCustomer, recordRepayment, getCustomer, ledger, recordAdjustment } from "../src/core/customers";
import { createSale, refundSale, voidSale, getSale, listSales } from "../src/core/sales";
import { addCashMovement, closeShift, getOpenShift, openShift, cashBreakdown } from "../src/core/shifts";
import { zReport, periodReport } from "../src/core/reports";
import { login, listLoginStaff } from "../src/core/staff";
import { updateShop } from "../src/core/shop";
import { saveItem } from "../src/core/catalog";
import { registry } from "../src/modules";
import { saveRule, staffEarnings, pickRule } from "../src/modules/services";
import { scopeShift } from "../src/core/reports";
import { barbershop } from "./support/fixture";

async function rejects(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toMatchObject({ code });
}

describe("money helpers", () => {
  it("rounds to the shop step, half up", () => {
    expect(roundingAdjustment(1234, 1)).toBe(0);
    expect(roundingAdjustment(1234, 10)).toBe(-4);
    expect(roundingAdjustment(1235, 10)).toBe(5);
    expect(roundingAdjustment(-1235, 10)).toBe(-5);
  });
  it("suggests quick cash amounts at or above the total", () => {
    expect(quickCashOptions(650)).toEqual([650, 700, 800, 1000, 2000]);
    expect(quickCashOptions(2000)).toEqual([2000]);
  });
  it("formats dinars with Latin or Arabic digits", () => {
    expect(formatDzd(12500)).toBe("12\u00a0500 DA");
    expect(formatDzd(1500, "arabic", "دج")).toBe("\u2066١\u00a0٥٠٠\u2069 دج");
  });
});

describe("setup", () => {
  it("creates shop, owner, device, modules and the preset catalog; migrations are idempotent", async () => {
    const { ctx, db } = await barbershop();
    expect(await migrate(db, registry)).toEqual([]);
    expect(await scalar(db, "SELECT COUNT(*) FROM device WHERE is_local = 1")).toBe(1);
    expect(await scalar(db, "SELECT enabled FROM module_setting WHERE module_key = 'services'")).toBe(1);
    expect(await scalar(db, "SELECT COUNT(*) FROM item")).toBeGreaterThan(5);
    const staff = await listLoginStaff(ctx);
    expect(staff.map((s) => s.name).sort()).toEqual(["Cashier", "Owner"]);
  });

  it("logs in with the right PIN only", async () => {
    const { ctx, cashier } = await barbershop();
    await expect(login(ctx, cashier.id, "1111")).resolves.toMatchObject({ role: "cashier" });
    await rejects(login(ctx, cashier.id, "9999"), "login_failed");
  });
});

describe("checkout", () => {
  it("saves a cash sale with change and numbers it per device and day", async () => {
    const { ctx, cashier, barberA, byFr } = await barbershop();
    await openShift(ctx, cashier, 2000);
    const coupe = byFr("Coupe homme");
    const gel = byFr("Gel coiffant");
    const s1 = await createSale(ctx, cashier, {
      lines: [{ itemId: coupe.id, qty: 1, staffId: barberA }, { itemId: gel.id, qty: 1 }],
      payments: [{ method: "cash", amount: 750, tendered: 1000 }],
    });
    expect(s1.number).toBe("A-20261209-0001");
    const detail = await getSale(ctx, s1.id);
    expect(detail).toMatchObject({ subtotal: 750, total: 750, status: "completed" });
    expect(detail!.payments[0]).toMatchObject({ method: "cash", amount: 750, tendered: 1000, change: 250 });
    expect(detail!.lines[0]!.name_snapshot).toBe("Coupe homme | حلاقة رجالية");

    const s2 = await createSale(ctx, cashier, {
      lines: [{ itemId: gel.id, qty: 2 }],
      payments: [{ method: "cash", amount: 700 }],
    });
    expect(s2.number).toBe("A-20261209-0002");
  });

  it("requires a barber on service lines when the services module is on", async () => {
    const { ctx, cashier, byFr } = await barbershop();
    await openShift(ctx, cashier, 0);
    await rejects(
      createSale(ctx, cashier, { lines: [{ itemId: byFr("Coupe homme").id, qty: 1 }], payments: [{ method: "cash", amount: 400 }] }),
      "staff_required",
    );
  });

  it("refuses a sale whose payments do not add up, and writes nothing", async () => {
    const { ctx, db, cashier, barberA, byFr } = await barbershop();
    await openShift(ctx, cashier, 0);
    await rejects(
      createSale(ctx, cashier, { lines: [{ itemId: byFr("Coupe homme").id, qty: 1, staffId: barberA }], payments: [{ method: "cash", amount: 300 }] }),
      "payment_mismatch",
    );
    expect(await scalar(db, "SELECT COUNT(*) FROM sale")).toBe(0);
    expect(await scalar(db, "SELECT COUNT(*) FROM sale_line")).toBe(0);
  });

  it("needs an open shift", async () => {
    const { ctx, cashier, byFr } = await barbershop();
    await rejects(
      createSale(ctx, cashier, { lines: [{ itemId: byFr("Gel coiffant").id, qty: 1 }], payments: [{ method: "cash", amount: 350 }] }),
      "no_open_shift",
    );
  });

  it("blocks discounts and price overrides for cashiers but allows them for the owner, with an audit entry", async () => {
    const { ctx, db, cashier, owner, byFr } = await barbershop();
    await openShift(ctx, cashier, 0);
    const gel = byFr("Gel coiffant");
    await rejects(createSale(ctx, cashier, { lines: [{ itemId: gel.id, qty: 1 }], discount: 50, payments: [{ method: "cash", amount: 300 }] }), "forbidden");
    await rejects(createSale(ctx, cashier, { lines: [{ itemId: gel.id, qty: 1, unitPrice: 300 }], payments: [{ method: "cash", amount: 300 }] }), "forbidden");
    await createSale(ctx, owner, { lines: [{ itemId: gel.id, qty: 1, unitPrice: 300 }], payments: [{ method: "cash", amount: 300 }] });
    expect(await scalar(db, "SELECT COUNT(*) FROM audit_log WHERE action = 'sale.price_override'")).toBe(1);
  });

  it("applies the shop rounding step to the total", async () => {
    const { ctx, owner, byFr } = await barbershop();
    await updateShop(ctx, { rounding_step: 10 });
    await openShift(ctx, owner, 0);
    const gel = byFr("Gel coiffant");
    const s = await createSale(ctx, owner, { lines: [{ itemId: gel.id, qty: 1 }], discount: 3, payments: [{ method: "cash", amount: 350 }] });
    expect(await getSale(ctx, s.id)).toMatchObject({ subtotal: 350, discount: 3, rounding: 3, total: 350 });
  });

  it("splits a payment between cash and transfer", async () => {
    const { ctx, cashier, byFr } = await barbershop();
    await openShift(ctx, cashier, 0);
    const s = await createSale(ctx, cashier, {
      lines: [{ itemId: byFr("Après-rasage").id, qty: 2 }],
      payments: [{ method: "cash", amount: 500, tendered: 500 }, { method: "transfer", amount: 700, reference: "BaridiMob 123" }],
    });
    expect((await getSale(ctx, s.id))!.payments.map((p) => p.method)).toEqual(["cash", "transfer"]);
  });
});

describe("history is immutable", () => {
  it("rejects edits and deletes of completed sales, lines and payments at the database level", async () => {
    const { ctx, db, cashier, byFr } = await barbershop();
    await openShift(ctx, cashier, 0);
    const s = await createSale(ctx, cashier, { lines: [{ itemId: byFr("Gel coiffant").id, qty: 1 }], payments: [{ method: "cash", amount: 350 }] });
    await expect(db.execute("UPDATE sale SET total = 1, subtotal = 1 WHERE id = ?", [s.id])).rejects.toThrow(/cannot be edited/);
    await expect(db.execute("DELETE FROM sale WHERE id = ?", [s.id])).rejects.toThrow(/cannot be deleted/);
    await expect(db.execute("UPDATE sale_line SET qty = 5 WHERE sale_id = ?", [s.id])).rejects.toThrow(/append-only/);
    await expect(db.execute("DELETE FROM payment WHERE sale_id = ?", [s.id])).rejects.toThrow(/append-only/);
  });

  it("keeps the sold name and price when the catalog changes later", async () => {
    const { ctx, cashier, owner, byFr } = await barbershop();
    await openShift(ctx, cashier, 0);
    const gel = byFr("Gel coiffant");
    const s = await createSale(ctx, cashier, { lines: [{ itemId: gel.id, qty: 1 }], payments: [{ method: "cash", amount: 350 }] });
    await saveItem(ctx, owner, { ...gel, active: true, id: gel.id, name_fr: "Gel fort", price: 500 });
    const d = await getSale(ctx, s.id);
    expect(d!.lines[0]).toMatchObject({ name_snapshot: "Gel coiffant | جل الشعر", unit_price: 350 });
  });
});

describe("customer credit (kridi)", () => {
  it("records credit sales, enforces the limit, and counts cash repayments in the drawer", async () => {
    const { ctx, cashier, barberA, byFr } = await barbershop();
    await openShift(ctx, cashier, 1000);
    const customer = await saveCustomer(ctx, cashier, { name: "Karim", phone: "0555 12 34 56", credit_limit: 1000 });
    const coupe = byFr("Coupe homme");
    await rejects(
      createSale(ctx, cashier, { lines: [{ itemId: coupe.id, qty: 1, staffId: barberA }], payments: [{ method: "credit", amount: 400 }] }),
      "customer_required_for_credit",
    );
    await createSale(ctx, cashier, { customerId: customer, lines: [{ itemId: coupe.id, qty: 2, staffId: barberA }], payments: [{ method: "credit", amount: 800 }] });
    expect((await getCustomer(ctx, customer))!.balance).toBe(800);
    await rejects(
      createSale(ctx, cashier, { customerId: customer, lines: [{ itemId: coupe.id, qty: 1, staffId: barberA }], payments: [{ method: "credit", amount: 400 }] }),
      "credit_limit_exceeded",
    );
    await recordRepayment(ctx, cashier, { customerId: customer, amount: 500, method: "cash" });
    expect((await getCustomer(ctx, customer))!.balance).toBe(300);
    const shift = (await getOpenShift(ctx))!;
    expect((await cashBreakdown(ctx.db, shift.id)).expected).toBe(1500);
    const entries = await ledger(ctx, customer);
    expect(entries.map((e) => [e.kind, e.amount, e.running_balance])).toEqual([
      ["credit_sale", 800, 800],
      ["repayment", -500, 300],
    ]);
  });

  it("lets only managers adjust a balance, with a reason", async () => {
    const { ctx, cashier, owner } = await barbershop();
    const customer = await saveCustomer(ctx, cashier, { name: "Amine" });
    await rejects(recordAdjustment(ctx, cashier, { customerId: customer, amount: 200, note: "old notebook" }), "forbidden");
    await recordAdjustment(ctx, owner, { customerId: customer, amount: 200, note: "old notebook" });
    expect((await getCustomer(ctx, customer))!.balance).toBe(200);
  });
});

describe("voids and refunds", () => {
  it("voids a sale in the open shift, reverses its credit, and blocks cashiers", async () => {
    const { ctx, cashier, owner, barberA, byFr } = await barbershop();
    await openShift(ctx, cashier, 0);
    const customer = await saveCustomer(ctx, cashier, { name: "Karim" });
    const s = await createSale(ctx, cashier, { customerId: customer, lines: [{ itemId: byFr("Coupe homme").id, qty: 1, staffId: barberA }], payments: [{ method: "credit", amount: 400 }] });
    await rejects(voidSale(ctx, cashier, s.id, "mistake"), "forbidden");
    await voidSale(ctx, owner, s.id, "mistake");
    expect((await getSale(ctx, s.id))!.status).toBe("voided");
    expect((await getCustomer(ctx, customer))!.balance).toBe(0);
    await rejects(voidSale(ctx, owner, s.id, "again"), "cannot_void");
  });

  it("refuses to void a sale from a closed shift", async () => {
    const { ctx, owner, byFr } = await barbershop();
    await openShift(ctx, owner, 0);
    const s = await createSale(ctx, owner, { lines: [{ itemId: byFr("Gel coiffant").id, qty: 1 }], payments: [{ method: "cash", amount: 350 }] });
    await closeShift(ctx, owner, { counts: [{ value: 200, kind: "note", count: 1 }, { value: 100, kind: "coin", count: 1 }, { value: 50, kind: "coin", count: 1 }] });
    await openShift(ctx, owner, 0);
    await rejects(voidSale(ctx, owner, s.id, "late"), "void_only_current_shift");
  });

  it("refunds part of a sale, then the rest, and the refunds add up to the original total exactly", async () => {
    const { ctx, owner, byFr } = await barbershop();
    await openShift(ctx, owner, 5000);
    const gel = byFr("Gel coiffant"); // 350
    const s = await createSale(ctx, owner, {
      lines: [{ itemId: gel.id, qty: 3, discount: 50 }],
      discount: 100,
      payments: [{ method: "cash", amount: 900 }],
    });
    const sale = (await getSale(ctx, s.id))!;
    expect(sale.total).toBe(900);
    const lineId = sale.lines[0]!.id;
    const r1 = await refundSale(ctx, owner, { saleId: s.id, lines: [{ saleLineId: lineId, qty: 1 }], method: "cash", reason: "damaged" });
    const r2 = await refundSale(ctx, owner, { saleId: s.id, method: "cash", reason: "changed mind" });
    expect(r1.total + r2.total).toBe(-900);
    expect((await getSale(ctx, s.id))!.status).toBe("refunded");
    await rejects(refundSale(ctx, owner, { saleId: s.id, method: "cash", reason: "x" }), "cannot_refund");
    const shift = (await getOpenShift(ctx))!;
    expect((await cashBreakdown(ctx.db, shift.id)).expected).toBe(5000);
  });

  it("will not refund more than was sold", async () => {
    const { ctx, owner, byFr } = await barbershop();
    await openShift(ctx, owner, 0);
    const s = await createSale(ctx, owner, { lines: [{ itemId: byFr("Gel coiffant").id, qty: 1 }], payments: [{ method: "cash", amount: 350 }] });
    const lineId = (await getSale(ctx, s.id))!.lines[0]!.id;
    await rejects(refundSale(ctx, owner, { saleId: s.id, lines: [{ saleLineId: lineId, qty: 2 }], method: "cash", reason: "x" }), "refund_exceeds_sold");
  });
});

describe("services module: commissions", () => {
  it("picks the most specific rule", () => {
    const rules = [
      { id: "all", staff_id: null, item_id: null, category_id: null, type: "percent" as const, value: 30 },
      { id: "cat", staff_id: null, item_id: null, category_id: "c1", type: "percent" as const, value: 40 },
      { id: "staff", staff_id: "s1", item_id: null, category_id: null, type: "percent" as const, value: 50 },
      { id: "staffItem", staff_id: "s1", item_id: "i1", category_id: null, type: "fixed" as const, value: 100 },
    ];
    expect(pickRule(rules, { staffId: "s1", itemId: "i1", categoryId: "c1" })!.id).toBe("staffItem");
    expect(pickRule(rules, { staffId: "s1", itemId: "i2", categoryId: "c1" })!.id).toBe("cat");
    expect(pickRule(rules, { staffId: "s1", itemId: "i2", categoryId: "c2" })!.id).toBe("staff");
    expect(pickRule(rules, { staffId: "s2", itemId: "i2", categoryId: "c2" })!.id).toBe("all");
  });

  it("stores commissions at sale time, takes them back on refund, and ignores voided sales", async () => {
    const { ctx, owner, barberA, barberB, byFr } = await barbershop();
    await saveRule(ctx, owner, { staff_id: null, item_id: null, category_id: null, type: "percent", value: 40 });
    await saveRule(ctx, owner, { staff_id: barberB, item_id: null, category_id: null, type: "percent", value: 50 });
    await saveRule(ctx, owner, { staff_id: null, item_id: byFr("Taille barbe").id, category_id: null, type: "fixed", value: 70 });
    await openShift(ctx, owner, 0);
    const coupe = byFr("Coupe homme"); // 400
    const barbe = byFr("Taille barbe"); // 200
    await createSale(ctx, owner, {
      lines: [{ itemId: coupe.id, qty: 1, staffId: barberA }, { itemId: barbe.id, qty: 1, staffId: barberA }],
      payments: [{ method: "cash", amount: 600 }],
    });
    const s2 = await createSale(ctx, owner, { lines: [{ itemId: coupe.id, qty: 2, staffId: barberB }], payments: [{ method: "cash", amount: 800 }] });
    const s3 = await createSale(ctx, owner, { lines: [{ itemId: coupe.id, qty: 1, staffId: barberB }], payments: [{ method: "cash", amount: 400 }] });
    await voidSale(ctx, owner, s3.id, "test");
    const line2 = (await getSale(ctx, s2.id))!.lines[0]!.id;
    await refundSale(ctx, owner, { saleId: s2.id, lines: [{ saleLineId: line2, qty: 1 }], method: "cash", reason: "unhappy" });

    const shift = (await getOpenShift(ctx))!;
    const earnings = await staffEarnings(ctx.db, scopeShift(shift.id));
    const a = earnings.find((e) => e.staff_id === barberA)!;
    const b = earnings.find((e) => e.staff_id === barberB)!;
    expect(a).toMatchObject({ services: 2, revenue: 600, commission: 160 + 70 });
    expect(b).toMatchObject({ services: 1, revenue: 400, commission: 200 });
  });
});

describe("shifts and Z-report", () => {
  it("matches the drawer to the dinar and reports over/short", async () => {
    const { ctx, cashier, barberA, byFr } = await barbershop();
    await openShift(ctx, cashier, 2000);
    await rejects(openShift(ctx, cashier, 0), "shift_already_open");
    const coupe = byFr("Coupe homme");
    await createSale(ctx, cashier, { lines: [{ itemId: coupe.id, qty: 1, staffId: barberA }], payments: [{ method: "cash", amount: 400, tendered: 1000 }] });
    await createSale(ctx, cashier, { lines: [{ itemId: coupe.id, qty: 1, staffId: barberA }], payments: [{ method: "transfer", amount: 400 }] });
    await addCashMovement(ctx, cashier, { kind: "out", amount: 300, reason: "Café et eau" });
    await rejects(addCashMovement(ctx, cashier, { kind: "out", amount: 99999, reason: "too much" }), "not_enough_cash");

    const shift = (await getOpenShift(ctx))!;
    const res = await closeShift(ctx, cashier, {
      counts: [{ value: 1000, kind: "note", count: 2 }, { value: 100, kind: "coin", count: 1 }],
    });
    expect(res).toMatchObject({ expected: 2100, counted: 2100, difference: 0 });

    const z = await zReport(ctx, shift.id);
    expect(z.summary).toMatchObject({ saleCount: 2, netSales: 800, net: 800, refundCount: 0, voidCount: 0 });
    expect(Object.fromEntries(z.payments.map((p) => [p.method, p.amount]))).toEqual({ cash: 400, transfer: 400 });
    expect(z.cash).toMatchObject({ openingFloat: 2000, cashSales: 400, cashOut: 300, expected: 2100, counted: 2100, difference: 0 });
    expect(z.byStaff[0]).toMatchObject({ label: "Barber A", amount: 800 });

    // A closed shift is final.
    await expect(ctx.db.execute("UPDATE shift SET counted_cash = 0 WHERE id = ?", [shift.id])).rejects.toThrow(/closed/);
  });

  it("builds a period report across days", async () => {
    const { ctx, clock, owner, byFr } = await barbershop();
    await openShift(ctx, owner, 0);
    await createSale(ctx, owner, { lines: [{ itemId: byFr("Gel coiffant").id, qty: 1 }], payments: [{ method: "cash", amount: 350 }] });
    clock.advance(24 * 3600 * 1000);
    await createSale(ctx, owner, { lines: [{ itemId: byFr("Gel coiffant").id, qty: 2 }], payments: [{ method: "cash", amount: 700 }] });
    const r = await periodReport(ctx, "2026-12-09", "2026-12-10");
    expect(r.byDay).toEqual([
      { day: "2026-12-09", count: 1, amount: 350 },
      { day: "2026-12-10", count: 1, amount: 700 },
    ]);
    expect(r.summary.net).toBe(1050);
    expect((await listSales(ctx, { from: "2026-12-10", to: "2026-12-10" }))[0]!.number).toBe("A-20261210-0001");
  });
});
