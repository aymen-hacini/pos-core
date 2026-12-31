import { describe, expect, it } from "vitest";
import { deleteItem, findItemByBarcode, listItems, saveItem } from "../src/core/catalog";
import { setModuleEnabled } from "../src/core/modules";
import { createSale } from "../src/core/sales";
import { openShift } from "../src/core/shifts";
import { gridAxes, listVariants, parseList, saveVariants, variantIndex } from "../src/core/variants";
import { setWeighed } from "../src/core/weight";
import { restock, stockOnHand } from "../src/modules/inventory";
import { barbershop } from "./support/fixture";

async function boutique() {
  const f = await barbershop();
  await setModuleEnabled(f.db, "inventory", true, new Date().toISOString());
  await openShift(f.ctx, f.owner, 1000);
  const tshirt = await saveItem(f.ctx, f.owner, { category_id: null, name_ar: "قميص", name_fr: "T-shirt", kind: "product", price: 1500, cost: 800 });
  return { ...f, tshirt };
}

describe("sizes and colours", () => {
  it("makes one item per size and colour, sold and stocked on its own", async () => {
    const { ctx, db, owner, tshirt } = await boutique();
    const rows: { size: string; color: string; price: number; barcode?: string }[] = ["S", "M", "L"].flatMap((size) => ["Noir", "Blanc"].map((color) => ({ size, color, price: size === "L" ? 1700 : 1500 })));
    rows[0]!.barcode = "2000000000017";
    await saveVariants(ctx, owner, tshirt, rows);
    const vs = await listVariants(db, tshirt);
    expect(vs).toHaveLength(6);
    expect(gridAxes(vs)).toEqual({ sizes: ["S", "M", "L"], colors: ["Noir", "Blanc"] });
    const idx = await variantIndex(ctx);
    expect(idx.models.get(tshirt)).toBe(6);
    expect(idx.children.size).toBe(6);
    const sNoir = await findItemByBarcode(ctx, "2000000000017");
    expect(sNoir?.name_fr).toBe("T-shirt · S / Noir");
    expect(sNoir?.cost).toBe(800);

    // The model itself is not sold; a variant is.
    await expect(createSale(ctx, owner, { lines: [{ itemId: tshirt, qty: 1 }], payments: [{ method: "cash", amount: 1500 }] }))
      .rejects.toMatchObject({ code: "pick_variant" });
    const lBlanc = vs.find((v) => v.size === "L" && v.color === "Blanc")!;
    await restock(ctx, owner, { itemId: lBlanc.item_id, qty: 5, unitCost: 900 });
    await createSale(ctx, owner, { lines: [{ itemId: lBlanc.item_id, qty: 2 }], payments: [{ method: "cash", amount: 3400 }] });
    expect(await stockOnHand(db, lBlanc.item_id)).toBe(3);
  });

  it("updates the grid: keeps ids, takes removed ones off sale, renames with the model", async () => {
    const { ctx, db, owner, tshirt } = await boutique();
    await saveVariants(ctx, owner, tshirt, [{ size: "S", color: "", price: 1500 }, { size: "M", color: "", price: 1500 }]);
    const before = await listVariants(db, tshirt);
    await saveVariants(ctx, owner, tshirt, [{ size: "M", color: "", price: 1600 }, { size: "XL", color: "", price: 1800 }]);
    const after = await listVariants(db, tshirt);
    expect(after.map((v) => v.size)).toEqual(["M", "XL"]);
    expect(after[0]!.item_id).toBe(before[1]!.item_id);
    expect(after[0]!.price).toBe(1600);
    expect((await listVariants(db, tshirt, { includeInactive: true })).length).toBe(3);

    await saveItem(ctx, owner, { category_id: null, name_ar: "تيشرت", name_fr: "Tee", kind: "product", price: 1500 , id: tshirt });
    expect((await listItems(ctx)).some((i) => i.name_fr === "Tee · XL")).toBe(true);

    await expect(saveVariants(ctx, owner, tshirt, [{ size: "M", color: "", price: 1 }, { size: "M", color: "", price: 2 }])).rejects.toMatchObject({ code: "duplicate_variant" });
    await expect(saveVariants(ctx, owner, tshirt, [{ size: " ", color: "", price: 1 }])).rejects.toMatchObject({ code: "variant_needs_size_or_color" });
    await expect(setWeighed(ctx, owner, tshirt, { weighed: true })).rejects.toMatchObject({ code: "variants_not_for_weighed" });

    await deleteItem(ctx, owner, tshirt);
    expect(await listVariants(db, tshirt)).toHaveLength(0);
  });

  it("parses typed lists", () => {
    expect(parseList("S, M ,L,, M")).toEqual(["S", "M", "L"]);
    expect(parseList("Noir;Bleu marine")).toEqual(["Noir", "Bleu marine"]);
    expect(parseList("أسود، أبيض؛ أزرق سماوي")).toEqual(["أسود", "أبيض", "أزرق سماوي"]);
  });
});

describe("clothing preset", () => {
  it("seeds models with their sizes and colours", async () => {
    const { openNodeDb } = await import("./support/node-db");
    const { migrate } = await import("../src/core/db/migrate");
    const { registry } = await import("../src/modules");
    const { setupShop } = await import("../src/core/shop");
    const db = openNodeDb();
    const ctx = { db, registry, clock: { now: () => new Date(2026, 11, 9, 10) } };
    await migrate(db, registry);
    await setupShop(ctx, { shopName: "Mode", businessType: "clothing", language: "fr", ownerName: "O", ownerPin: "1234" });
    const tshirt = (await listItems(ctx)).find((i) => i.name_fr === "T-shirt")!;
    const vs = await listVariants(db, tshirt.id);
    expect(vs).toHaveLength(8);
    expect(gridAxes(vs).colors).toEqual(["Noir", "Blanc"]);
    expect((await listItems(ctx)).find((i) => i.id === vs[0]!.item_id)!.name_ar).toBe("قميص قطني · S / أسود");
    const baskets = (await listItems(ctx)).find((i) => i.name_fr === "Baskets")!;
    expect((await listVariants(db, baskets.id)).map((v) => v.size)).toEqual(["40", "41", "42", "43", "44"]);
  });
});
