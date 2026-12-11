import { describe, expect, it } from "vitest";
import { saveItem } from "../src/core/catalog";
import { customerBalance } from "../src/core/customers";
import { setModuleEnabled } from "../src/core/modules";
import { expectedCash } from "../src/core/shifts";
import { createSale } from "../src/core/sales";
import { getOpenShift, openShift } from "../src/core/shifts";
import {
  addRepairNote, cancelRepair, createRepair, getRepair, listRepairs, markRepairDelivered, setRepairLines, setRepairStatus, updateRepair,
} from "../src/modules/repairs";
import { barbershop } from "./support/fixture";

async function workshop() {
  const f = await barbershop();
  await setModuleEnabled(f.db, "repairs", true, new Date().toISOString());
  await openShift(f.ctx, f.owner, 1000);
  const screen = await saveItem(f.ctx, f.owner, { category_id: null, name_ar: "تغيير الشاشة", name_fr: "Changement d'écran", kind: "product", price: 3000 });
  const part = await saveItem(f.ctx, f.owner, { category_id: null, name_ar: "شاشة", name_fr: "Écran Redmi", kind: "product", price: 4500 });
  return { ...f, screen, part };
}

describe("repair tickets", () => {
  it("takes the device in with a deposit, tracks it, and charges the rest at pick-up", async () => {
    const { ctx, db, owner, screen, part, clock } = await workshop();
    const r = await createRepair(ctx, owner, {
      customerName: "Karim", customerPhone: "0555 12 34 56", device: "Redmi Note 12", serial: "490154203237518",
      problem: "Écran cassé", accessories: "Coque", estimate: 7500, deposit: 2000, promisedOn: "2026-12-12",
    });
    expect(r.number).toBe(1);
    const shift = (await getOpenShift(ctx))!;
    expect(await expectedCash(db, shift.id)).toBe(3000); // 1000 float + 2000 deposit
    let t = (await getRepair(ctx, r.id))!;
    expect(t).toMatchObject({ status: "received", customer_name: "Karim", customer_phone: "0555123456", deposit: 2000, estimate: 7500 });
    expect(await customerBalance(db, t.customer_id)).toBe(-2000);

    clock.advance(3600_000);
    await setRepairStatus(ctx, owner, r.id, "in_progress", "Écran commandé");
    await addRepairNote(ctx, owner, r.id, "Client prévenu");
    await setRepairLines(ctx, owner, r.id, [{ itemId: screen, qty: 1, price: 3000 }, { itemId: part, qty: 1, price: 4500 }]);
    await setRepairStatus(ctx, owner, r.id, "ready");
    t = (await getRepair(ctx, r.id))!;
    expect(t.total).toBe(7500);
    expect(t.events.map((e) => e.status)).toEqual(["received", "in_progress", null, "ready"]);
    expect((await listRepairs(ctx, { open: true, search: "0555" }))).toHaveLength(1);
    expect((await listRepairs(ctx, { search: "3237518" }))).toHaveLength(1);
    expect((await listRepairs(ctx, { search: "#1" }))).toHaveLength(1);

    // Pick-up: the deposit is paid from the customer's account, the rest in cash.
    const sale = await createSale(ctx, owner, {
      lines: t.lines.map((l) => ({ itemId: l.item_id, qty: l.qty })), customerId: t.customer_id,
      payments: [{ method: "credit", amount: 2000 }, { method: "cash", amount: 5500 }],
    });
    await markRepairDelivered(ctx, owner, r.id, sale.id);
    expect(await customerBalance(db, t.customer_id)).toBe(0);
    expect(await expectedCash(db, shift.id)).toBe(8500);
    t = (await getRepair(ctx, r.id))!;
    expect(t).toMatchObject({ status: "delivered", sale_number: sale.number });
    await expect(setRepairStatus(ctx, owner, r.id, "ready")).rejects.toMatchObject({ code: "repair_closed" });
    expect(await listRepairs(ctx, { open: true })).toHaveLength(0);
  });

  it("finds the customer by phone, and gives the deposit back when cancelled", async () => {
    const { ctx, db, owner } = await workshop();
    const a = await createRepair(ctx, owner, { customerName: "Sara", customerPhone: "0661000000", device: "Laptop HP", problem: "Ne démarre pas", deposit: 1000 });
    const b = await createRepair(ctx, owner, { customerName: "S.", customerPhone: "0661 00 00 00", device: "Tablette", problem: "Batterie" });
    const ta = (await getRepair(ctx, a.id))!;
    expect((await getRepair(ctx, b.id))!.customer_id).toBe(ta.customer_id);
    expect(b.number).toBe(2);
    await updateRepair(ctx, owner, a.id, { estimate: 5000, promisedOn: "2026-12-20" });
    await expect(updateRepair(ctx, owner, a.id, { promisedOn: "20/12" })).rejects.toMatchObject({ code: "invalid_date" });
    await cancelRepair(ctx, owner, a.id, { reason: "Trop cher", returnDeposit: true });
    expect(await customerBalance(db, ta.customer_id)).toBe(0);
    const shift = (await getOpenShift(ctx))!;
    expect(await expectedCash(db, shift.id)).toBe(1000);
    expect((await getRepair(ctx, a.id))!.status).toBe("cancelled");
    await expect(createRepair(ctx, owner, { customerName: "X", device: "", problem: "p" })).rejects.toMatchObject({ code: "device_required" });
  });

  it("only closes with a sale to the same customer", async () => {
    const { ctx, owner, screen } = await workshop();
    const r = await createRepair(ctx, owner, { customerName: "Nadia", customerPhone: "0770", device: "Montre", problem: "Pile" });
    const other = await createSale(ctx, owner, { lines: [{ itemId: screen, qty: 1 }], payments: [{ method: "cash", amount: 3000 }] });
    await expect(markRepairDelivered(ctx, owner, r.id, other.id)).rejects.toMatchObject({ code: "repair_customer_mismatch" });
  });
});
