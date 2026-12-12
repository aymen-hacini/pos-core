import { describe, expect, it } from "vitest";
import { createSale } from "../src/core/sales";
import { openShift } from "../src/core/shifts";
import { countStock, restock, setStockSettings } from "../src/modules/inventory";
import { createSupplierOrder, listSupplierOrders, orderMessage, productionPlan, reorderSuggestions } from "../src/modules/inventory/reorder";
import { receivePurchase, saveSupplier } from "../src/modules/suppliers";
import { barbershop } from "./support/fixture";

describe("smart reorder", () => {
  it("suggests enough for a week at the current pace, by supplier, and counts usage found at a count", async () => {
    const { ctx, owner, byFr, clock } = await barbershop();
    const gel = byFr("Gel coiffant");
    const after = byFr("Après-rasage");
    const sup = await saveSupplier(ctx, owner, { name: "Cosmetix", phone: "0550123456" });
    await receivePurchase(ctx, owner, { supplierId: sup, lines: [{ itemId: gel.id, qty: 40, unitCost: 200 }] });
    await restock(ctx, owner, { itemId: after.id, qty: 10 });
    await setStockSettings(ctx, owner, gel.id, { track: true, minQty: 5 });
    await openShift(ctx, owner, 0);
    // 14 days, 2 gels a day.
    for (let d = 0; d < 14; d++) {
      await createSale(ctx, owner, { lines: [{ itemId: gel.id, qty: 2 }], payments: [{ method: "cash", amount: 700 }] });
      clock.advance(86400_000);
    }
    // The after-shave is an "ingredient": never sold, but the count found 7 used.
    await countStock(ctx, owner, { itemId: after.id, counted: 3 });
    const rows = await reorderSuggestions(ctx, { cover: 7 });
    const g = rows.find((r) => r.item_id === gel.id)!;
    expect(g).toMatchObject({ qty: 12, used: 28, per_day: 2, days_left: 6, suggested: 7, supplier_name: "Cosmetix" });
    const a = rows.find((r) => r.item_id === after.id)!;
    expect(a).toMatchObject({ qty: 3, used: 7, supplier_id: null, suggested: 1 });

    const o = await createSupplierOrder(ctx, owner, { supplierId: sup, lines: [{ itemId: gel.id, name_fr: gel.name_fr, name_ar: gel.name_ar, qty: g.suggested }] });
    expect(o.number).toBe(1);
    const [saved] = await listSupplierOrders(ctx, { open: true });
    expect(orderMessage(saved!, "fr", { hello: "Bonjour", supplier: "Cosmetix", intro: "Commande :", thanks: "Merci", kg: "kg", shop: "Salon" })).toBe("Bonjour Cosmetix,\nCommande :\n\n- 7 × Gel coiffant\n\nMerci\nSalon");
  });

  it("plans a bakery day from the same weekday's sales", async () => {
    const { ctx, owner, byFr, clock } = await barbershop();
    const gel = byFr("Gel coiffant");
    await openShift(ctx, owner, 0);
    for (let w = 0; w < 4; w++) {
      await createSale(ctx, owner, { lines: [{ itemId: gel.id, qty: 3 + w }], payments: [{ method: "cash", amount: 350 * (3 + w) }] });
      clock.advance(7 * 86400_000);
    }
    const day = clock.now().toISOString().slice(0, 10);
    const plan = await productionPlan(ctx, `${day}`);
    expect(plan[0]).toMatchObject({ item_id: gel.id, usual: 4.5, ordered: 0, plan: 5 });
  });
});
