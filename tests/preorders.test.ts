import { describe, expect, it } from "vitest";
import { saveItem } from "../src/core/catalog";
import { customerBalance } from "../src/core/customers";
import { setModuleEnabled } from "../src/core/modules";
import { createSale } from "../src/core/sales";
import { expectedCash, getOpenShift, openShift } from "../src/core/shifts";
import {
  cancelPreorder, createPreorder, getPreorder, listPreorders, markPreorderPickedUp, productionList, setPreorderReady, updatePreorder,
} from "../src/modules/preorders";
import { barbershop } from "./support/fixture";

async function bakery() {
  const f = await barbershop();
  await setModuleEnabled(f.db, "preorders", true, new Date().toISOString());
  await openShift(f.ctx, f.owner, 1000);
  const cake = await saveItem(f.ctx, f.owner, { category_id: null, name_ar: "كعكة", name_fr: "Gâteau", kind: "product", price: 3500 });
  const pizza = await saveItem(f.ctx, f.owner, { category_id: null, name_ar: "بيتزا", name_fr: "Mini-pizza", kind: "product", price: 30 });
  return { ...f, cake, pizza };
}

describe("pre-orders", () => {
  it("takes an order with a deposit and sells it at pick-up", async () => {
    const { ctx, db, owner, cake, pizza } = await bakery();
    const p = await createPreorder(ctx, owner, {
      customerName: "Lina", customerPhone: "0661 00 11 22", pickupOn: "2026-12-12", pickupTime: "17:30", note: "Joyeux anniversaire Lina",
      lines: [{ itemId: cake, qty: 1, unitPrice: 4000 }, { itemId: pizza, qty: 50, unitPrice: 30 }], deposit: 2000,
    });
    expect(p.number).toBe(1);
    let o = (await getPreorder(ctx, p.id))!;
    expect(o).toMatchObject({ status: "open", total: 5500, deposit: 2000, customer_phone: "0661001122", pickup_time: "17:30" });
    expect(await customerBalance(db, o.customer_id)).toBe(-2000);
    const shift = (await getOpenShift(ctx))!;
    expect(await expectedCash(db, shift.id)).toBe(3000);

    await createPreorder(ctx, owner, { customerName: "Rami", pickupOn: "2026-12-12", lines: [{ itemId: pizza, qty: 30, unitPrice: 30 }] });
    expect(await productionList(ctx, "2026-12-12")).toMatchObject([{ name_fr: "Mini-pizza", qty: 80, orders: 2 }, { name_fr: "Gâteau", qty: 1 }]);
    expect((await listPreorders(ctx, { from: "2026-12-12", to: "2026-12-12" })).map((x) => x.number)).toEqual([1, 2]);
    expect(await listPreorders(ctx, { search: "anniv" })).toHaveLength(1);

    await updatePreorder(ctx, owner, p.id, { lines: [{ itemId: cake, qty: 1, unitPrice: 4000 }, { itemId: pizza, qty: 40, unitPrice: 30 }], pickupTime: "18:00" });
    await setPreorderReady(ctx, owner, p.id, true);
    o = (await getPreorder(ctx, p.id))!;
    expect(o).toMatchObject({ status: "ready", total: 5200, pickup_time: "18:00" });

    const sale = await createSale(ctx, owner, {
      lines: o.lines.map((l) => ({ itemId: l.item_id, qty: l.qty, unitPrice: l.unit_price })), customerId: o.customer_id,
      payments: [{ method: "credit", amount: 2000 }, { method: "cash", amount: 3200 }],
    });
    await markPreorderPickedUp(ctx, owner, p.id, sale.id);
    expect(await customerBalance(db, o.customer_id)).toBe(0);
    expect((await getPreorder(ctx, p.id))!).toMatchObject({ status: "picked_up", sale_number: sale.number });
    await expect(setPreorderReady(ctx, owner, p.id, false)).rejects.toMatchObject({ code: "preorder_closed" });
  });

  it("refuses bad input and gives the deposit back on cancel", async () => {
    const { ctx, db, owner, cake } = await bakery();
    const line = [{ itemId: cake, qty: 1, unitPrice: 3500 }];
    await expect(createPreorder(ctx, owner, { customerName: "X", pickupOn: "2026-13-01", lines: line })).rejects.toMatchObject({ code: "invalid_date" });
    await expect(createPreorder(ctx, owner, { customerName: "X", pickupOn: "2026-12-12", pickupTime: "25:00", lines: line })).rejects.toMatchObject({ code: "invalid_time" });
    await expect(createPreorder(ctx, owner, { customerName: "X", pickupOn: "2026-12-12", lines: line, deposit: 4000 })).rejects.toMatchObject({ code: "deposit_too_high" });
    const p = await createPreorder(ctx, owner, { customerName: "Sara", pickupOn: "2026-12-12", lines: line, deposit: 1000 });
    await cancelPreorder(ctx, owner, p.id, { reason: "Annulé par la cliente", returnDeposit: true });
    const o = (await getPreorder(ctx, p.id))!;
    expect(o.status).toBe("cancelled");
    expect(await customerBalance(db, o.customer_id)).toBe(0);
    expect(await expectedCash(db, (await getOpenShift(ctx))!.id)).toBe(1000);
  });
});
