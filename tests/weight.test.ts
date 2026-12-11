import { describe, expect, it } from "vitest";
import { saveItem } from "../src/core/catalog";
import { scalar } from "../src/core/db/types";
import { createSale, getSale, refundSale, weighPrice } from "../src/core/sales";
import { openShift } from "../src/core/shifts";
import {
  DEFAULT_SCALE, findItemByPlu, formatWeight, makeScaleBarcode, parseScaleBarcode, parseWeightInput, setWeighed, weighedMap,
} from "../src/core/weight";
import { restock, setStockSettings, stockOnHand, stockValue } from "../src/modules/inventory";
import { setModuleEnabled } from "../src/core/modules";
import { barbershop } from "./support/fixture";

async function shop() {
  const f = await barbershop();
  await setModuleEnabled(f.db, "inventory", true, new Date().toISOString());
  await openShift(f.ctx, f.owner, 1000);
  const tomato = await saveItem(f.ctx, f.owner, { category_id: null, name_ar: "طماطم", name_fr: "Tomates", kind: "product", price: 120, cost: 80 });
  await setWeighed(f.ctx, f.owner, tomato, { weighed: true, plu: "00042" });
  return { ...f, tomato };
}

describe("weighed goods", () => {
  it("parses what the cashier types and formats weights", () => {
    expect(parseWeightInput("1,25")).toBe(1250);
    expect(parseWeightInput("0.750 kg")).toBe(750);
    expect(parseWeightInput("750g")).toBe(750);
    expect(parseWeightInput("1,2345")).toBeNull();
    expect(parseWeightInput("0")).toBeNull();
    expect(formatWeight(1250, "fr")).toBe("1,25 kg");
    expect(formatWeight(750, "ar")).toBe("750 غ");
    expect(weighPrice(120, 1250)).toBe(150);
    expect(weighPrice(990, 333)).toBe(330);
  });

  it("reads scale labels: weight or price, prefix and check digit", () => {
    const code = makeScaleBarcode("21", "42", 1250, DEFAULT_SCALE);
    expect(code).toHaveLength(13);
    expect(parseScaleBarcode(code, DEFAULT_SCALE)).toEqual({ plu: "42", grams: 1250 });
    expect(parseScaleBarcode(code.slice(0, 12) + ((Number(code[12]) + 1) % 10), DEFAULT_SCALE)).toBeNull();
    expect(parseScaleBarcode("2001234567893", DEFAULT_SCALE)).toBeNull(); // 20: shop's own codes
    expect(parseScaleBarcode("4006381333931", DEFAULT_SCALE)).toBeNull();
    const priced = makeScaleBarcode("28", "42", 150, { pluDigits: 4 });
    expect(parseScaleBarcode(priced, { ...DEFAULT_SCALE, pluDigits: 4, value: "price" })).toEqual({ plu: "42", price: 150 });
  });

  it("sells, refunds and moves stock by the gram", async () => {
    const { ctx, db, owner, tomato } = await shop();
    expect(await findItemByPlu(ctx, "42")).toBe(tomato);
    expect((await weighedMap(ctx)).get(tomato)).toBe("42");
    await setStockSettings(ctx, owner, tomato, { track: true, minQty: 2000 });
    await restock(ctx, owner, { itemId: tomato, qty: 10_000, unitCost: 80 });

    const s = await createSale(ctx, owner, { lines: [{ itemId: tomato, qty: 1, grams: 1250 }], payments: [{ method: "cash", amount: 150 }] });
    const sale = (await getSale(ctx, s.id))!;
    expect(sale.lines[0]).toMatchObject({ qty: 1, unit_price: 150, line_total: 150, grams: 1250, price_per_kg: 120 });
    expect(await stockOnHand(db, tomato)).toBe(8750);
    expect((await stockValue(ctx)).costValue).toBe(700); // 8.75 kg x 80

    const r = await refundSale(ctx, owner, { saleId: s.id, method: "cash", reason: "abîmées" });
    const refund = (await getSale(ctx, r.id))!;
    expect(refund.lines[0]).toMatchObject({ qty: -1, grams: -1250, line_total: -150 });
    expect(await stockOnHand(db, tomato)).toBe(10_000);
  });

  it("takes the price printed by a price-embedded scale", async () => {
    const { ctx, owner, tomato } = await shop();
    const s = await createSale(ctx, owner, { lines: [{ itemId: tomato, qty: 1, scalePrice: 95 }], payments: [{ method: "cash", amount: 95 }] });
    expect((await getSale(ctx, s.id))!.lines[0]).toMatchObject({ unit_price: 95, grams: 792 });
  });

  it("refuses a weighed line without weight, a weight on a normal item, and silly weights", async () => {
    const { ctx, owner, tomato, byFr } = await shop();
    const pay = (amount: number) => [{ method: "cash" as const, amount }];
    await expect(createSale(ctx, owner, { lines: [{ itemId: tomato, qty: 1 }], payments: pay(120) })).rejects.toMatchObject({ code: "weight_required" });
    await expect(createSale(ctx, owner, { lines: [{ itemId: tomato, qty: 2, grams: 500 }], payments: pay(120) })).rejects.toMatchObject({ code: "invalid_qty" });
    await expect(createSale(ctx, owner, { lines: [{ itemId: tomato, qty: 1, grams: 200_000 }], payments: pay(1) })).rejects.toMatchObject({ code: "invalid_weight" });
    await expect(createSale(ctx, owner, { lines: [{ itemId: byFr("Gel coiffant").id, qty: 1, grams: 500 }], payments: pay(350) })).rejects.toMatchObject({ code: "not_weighed" });
    const other = await saveItem(ctx, owner, { category_id: null, name_ar: "بصل", name_fr: "Oignons", kind: "product", price: 60 });
    await expect(setWeighed(ctx, owner, other, { weighed: true, plu: "42" })).rejects.toMatchObject({ code: "plu_taken" });
    await setWeighed(ctx, owner, tomato, { weighed: false });
    expect(await scalar(ctx.db, "SELECT COUNT(*) FROM item_weight")).toBe(0);
  });
});
