import { describe, expect, it } from "vitest";
import { saveItem } from "../src/core/catalog";
import { createSale, getSale, refundSale, voidSale } from "../src/core/sales";
import { findSerial, isValidImei, normalizeSerial, serialRules, setSerialRule, warrantyUntil } from "../src/core/serials";
import { openShift } from "../src/core/shifts";
import { setWeighed } from "../src/core/weight";
import { barbershop } from "./support/fixture";

async function phoneShop() {
  const f = await barbershop();
  await openShift(f.ctx, f.owner, 1000);
  const phone = await saveItem(f.ctx, f.owner, { category_id: null, name_ar: "هاتف", name_fr: "Redmi 13", kind: "product", price: 30000 });
  await setSerialRule(f.ctx, f.owner, phone, { on: true, warrantyMonths: 12 });
  return { ...f, phone };
}

describe("serial numbers and warranty", () => {
  it("works out warranty dates and checks IMEIs", () => {
    expect(warrantyUntil(new Date(2026, 11, 9), 12)).toBe("2027-12-09");
    expect(warrantyUntil(new Date(2026, 0, 31), 1)).toBe("2026-02-28");
    expect(warrantyUntil(new Date(2026, 0, 31), 0)).toBeNull();
    expect(isValidImei("490154203237518")).toBe(true);
    expect(isValidImei("490154203237519")).toBe(false);
    expect(normalizeSerial(" sn-12 34 ")).toBe("SN1234");
  });

  it("sells with serials, keeps the warranty, finds the customer's phone", async () => {
    const { ctx, owner, phone, clock } = await phoneShop();
    expect((await serialRules(ctx)).get(phone)).toBe(12);
    const pay = (amount: number) => [{ method: "cash" as const, amount }];
    await expect(createSale(ctx, owner, { lines: [{ itemId: phone, qty: 1 }], payments: pay(30000) })).rejects.toMatchObject({ code: "serial_required" });
    await expect(createSale(ctx, owner, { lines: [{ itemId: phone, qty: 2, serials: ["490154203237518", "490154203237518"] }], payments: pay(60000) }))
      .rejects.toMatchObject({ code: "serial_twice" });

    const s = await createSale(ctx, owner, { lines: [{ itemId: phone, qty: 1, serials: ["4901 5420 3237 518"] }], payments: pay(30000) });
    const line = (await getSale(ctx, s.id))!.lines[0]!;
    expect(line.serials).toEqual([{ serial: "490154203237518", warranty_until: "2027-12-09" }]);
    await expect(createSale(ctx, owner, { lines: [{ itemId: phone, qty: 1, serials: ["490154203237518"] }], payments: pay(30000) }))
      .rejects.toMatchObject({ code: "serial_already_sold" });

    const found = await findSerial(ctx, "3237518");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ sale_number: s.number, status: "sold", warranty_until: "2027-12-09" });

    // Given back: the same phone can be sold again.
    await refundSale(ctx, owner, { saleId: s.id, method: "cash", reason: "retour" });
    expect((await findSerial(ctx, "490154203237518"))[0]!.status).toBe("refunded");
    clock.advance(60_000);
    const again = await createSale(ctx, owner, { lines: [{ itemId: phone, qty: 1, serials: ["490154203237518"] }], payments: pay(30000) });
    await voidSale(ctx, owner, again.id, "erreur");
    expect((await findSerial(ctx, "490154203237518")).map((r) => r.status)).toEqual(["voided", "refunded"]);
  });

  it("refuses serials where they don't belong", async () => {
    const { ctx, owner, phone } = await phoneShop();
    const cable = await saveItem(ctx, owner, { category_id: null, name_ar: "كابل", name_fr: "Câble", kind: "product", price: 500 });
    await expect(createSale(ctx, owner, { lines: [{ itemId: cable, qty: 1, serials: ["ABC123"] }], payments: [{ method: "cash", amount: 500 }] }))
      .rejects.toMatchObject({ code: "no_serial_for_item" });
    await expect(setSerialRule(ctx, owner, phone, { on: true, warrantyMonths: 200 })).rejects.toMatchObject({ code: "invalid_warranty" });
    const tomato = await saveItem(ctx, owner, { category_id: null, name_ar: "طماطم", name_fr: "Tomates", kind: "product", price: 120 });
    await setWeighed(ctx, owner, tomato, { weighed: true });
    await expect(setSerialRule(ctx, owner, tomato, { on: true })).rejects.toMatchObject({ code: "serials_not_for_weighed" });
    await setSerialRule(ctx, owner, phone, { on: false });
    expect((await serialRules(ctx)).has(phone)).toBe(false);
  });
});

describe("phone preset", () => {
  it("asks for an IMEI on phones, with their warranty", async () => {
    const { openNodeDb } = await import("./support/node-db");
    const { migrate } = await import("../src/core/db/migrate");
    const { registry } = await import("../src/modules");
    const { setupShop } = await import("../src/core/shop");
    const { listItems } = await import("../src/core/catalog");
    const db = openNodeDb();
    const ctx = { db, registry, clock: { now: () => new Date(2026, 11, 9, 10) } };
    await migrate(db, registry);
    await setupShop(ctx, { shopName: "Phone", businessType: "phone", language: "fr", ownerName: "O", ownerPin: "1234" });
    const items = await listItems(ctx);
    const rules = await serialRules(ctx);
    expect(rules.get(items.find((i) => i.name_fr === "Smartphone")!.id)).toBe(12);
    expect(rules.has(items.find((i) => i.name_fr === "Chargeur")!.id)).toBe(false);
  });
});
