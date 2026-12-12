import { describe, expect, it } from "vitest";
import { scalar } from "../src/core/db/types";
import { expectedCash, openShift } from "../src/core/shifts";
import { stockOnHand } from "../src/modules/inventory";
import {
  deleteSupplier, listSuppliers, paySupplier, purchaseLines, receivePurchase, saveSupplier, supplierBalance, supplierDebts, supplierLedger, totalOwed,
} from "../src/modules/suppliers";
import { barbershop } from "./support/fixture";

async function rejects(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toMatchObject({ code });
}

describe("suppliers", () => {
  it("receives a delivery: stock in, cost updated, total owed", async () => {
    const { ctx, db, owner, byFr } = await barbershop();
    const gel = byFr("Gel coiffant");
    const sup = await saveSupplier(ctx, owner, { name: "Cosmetix Alger", phone: "0550" });
    const p = await receivePurchase(ctx, owner, { supplierId: sup, reference: "FA-17", lines: [{ itemId: gel.id, qty: 12, unitCost: 210 }] });
    expect(p).toMatchObject({ number: 1, total: 2520 });
    expect(await stockOnHand(db, gel.id)).toBe(12);
    expect(await scalar(db, "SELECT cost FROM item WHERE id = ?", [gel.id])).toBe(210);
    expect(await supplierBalance(db, sup)).toBe(2520);
    expect((await purchaseLines(ctx, p.id))[0]).toMatchObject({ qty: 12, line_total: 2520 });
    expect((await listSuppliers(ctx))[0]).toMatchObject({ name: "Cosmetix Alger", balance: 2520 });
  });

  it("pays in cash from the drawer during a shift, and keeps the till right", async () => {
    const { ctx, db, owner, byFr } = await barbershop();
    const shift = await openShift(ctx, owner, 5000);
    const sup = await saveSupplier(ctx, owner, { name: "Grossiste" });
    await receivePurchase(ctx, owner, { supplierId: sup, lines: [{ itemId: byFr("Gel coiffant").id, qty: 10, unitCost: 200 }], payment: { amount: 1000, method: "cash" } });
    expect(await supplierBalance(db, sup)).toBe(1000);
    expect(await expectedCash(db, shift.id)).toBe(4000);
    await paySupplier(ctx, owner, { supplierId: sup, amount: 1000, method: "transfer" });
    expect(await expectedCash(db, shift.id)).toBe(4000);
    expect(await totalOwed(db)).toBe(0);
    expect((await supplierLedger(ctx, sup)).map((e) => e.balance)).toEqual([0, 1000, 2000]);
    await rejects(paySupplier(ctx, owner, { supplierId: sup, amount: 99999, method: "cash" }), "not_enough_cash");
  });

  it("refuses bad input, cashiers, and deleting a supplier still owed", async () => {
    const { ctx, owner, cashier, byFr } = await barbershop();
    const sup = await saveSupplier(ctx, owner, { name: "X" });
    await rejects(saveSupplier(ctx, cashier, { name: "Y" }), "forbidden");
    await rejects(receivePurchase(ctx, owner, { supplierId: sup, lines: [] }), "empty_cart");
    await rejects(receivePurchase(ctx, owner, { supplierId: sup, lines: [{ itemId: byFr("Gel coiffant").id, qty: 0, unitCost: 1 }] }), "invalid_qty");
    await receivePurchase(ctx, owner, { supplierId: sup, lines: [{ itemId: byFr("Gel coiffant").id, qty: 1, unitCost: 100 }] });
    await rejects(deleteSupplier(ctx, owner, sup), "supplier_has_balance");
    await paySupplier(ctx, owner, { supplierId: sup, amount: 100, method: "cheque" });
    await deleteSupplier(ctx, owner, sup);
    expect(await listSuppliers(ctx)).toEqual([]);
  });
});

describe("supplier debts", () => {
  it("dates each delivery from the supplier's terms and pays off the oldest first", async () => {
    const { ctx, owner, byFr, clock } = await barbershop();
    const gel = byFr("Gel coiffant").id;
    const sup = await saveSupplier(ctx, owner, { name: "Grossiste", phone: "0550 12 34 56", termsDays: 30 });
    expect((await listSuppliers(ctx))[0]!.terms_days).toBe(30);
    await receivePurchase(ctx, owner, { supplierId: sup, lines: [{ itemId: gel, qty: 10, unitCost: 100 }] }); // 1000, due 2027-01-08
    clock.advance(20 * 86400_000);
    await receivePurchase(ctx, owner, { supplierId: sup, lines: [{ itemId: gel, qty: 5, unitCost: 100 }], dueOn: "2027-01-02" }); // 500
    await paySupplier(ctx, owner, { supplierId: sup, amount: 400, method: "transfer" });
    let d = await supplierDebts(ctx, "2026-12-29");
    expect(d.owed).toBe(1100);
    expect(d.deliveries.map((x) => [x.number, x.unpaid, x.due_on, x.status])).toEqual([[2, 500, "2027-01-02", "soon"], [1, 600, "2027-01-08", "later"]]);
    d = await supplierDebts(ctx, "2027-01-05");
    expect(d).toMatchObject({ overdue: 500, dueSoon: 600 });
    await paySupplier(ctx, owner, { supplierId: sup, amount: 600, method: "cash" });
    d = await supplierDebts(ctx, "2027-01-05");
    expect(d.deliveries).toEqual([expect.objectContaining({ number: 2, unpaid: 500, status: "overdue" })]);
  });
});
