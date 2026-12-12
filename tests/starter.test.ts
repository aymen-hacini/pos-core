import { describe, expect, it } from "vitest";
import { findItemByBarcode, listCategories, saveItem } from "../src/core/catalog";
import { isUnpriced, loadStarterCatalog, starterProduct, type StarterCatalog } from "../src/core/starter";
import grocery from "../src/data/starter-grocery.json";
import { barbershop } from "./support/fixture";

const data: StarterCatalog = {
  source: "test",
  categories: [
    { key: "dairy", fr: "Lait, beurre et yaourts", ar: "حليب وزبدة وياغورت", color: "#38bdf8" },
    { key: "drinks", fr: "Boissons et jus", ar: "مشروبات وعصائر", color: "#2563eb" },
    { key: "other", fr: "Divers", ar: "متنوعات", color: "#64748b" },
  ],
  items: [
    ["6130760001277", "Yaourt Soummam 170 g", "ياغورت Soummam 170 غ", 0],
    ["6130002003755", "Jus d'orange Rouiba", "عصير Rouiba", 1],
    ["6130093062815", "Boisson gazeuse citron Ifri 1,25 L", "مشروب غازي Ifri 1,25 ل", 1],
    ["6130000000000", "Divers", "متنوعات", 2],
  ],
};

describe("starter catalogue", () => {
  it("loads the chosen shelves without prices, once, keeping the shop's own products", async () => {
    const { ctx, owner, cashier } = await barbershop();
    // The shop already sells this juice at its own price.
    await saveItem(ctx, owner, { category_id: null, name_ar: "عصير", name_fr: "Jus maison", kind: "product", price: 120, barcode: "6130002003755" });
    await expect(loadStarterCatalog(ctx, cashier, data)).rejects.toThrow();

    const res = await loadStarterCatalog(ctx, owner, data, { categories: ["dairy", "drinks"] });
    expect(res).toEqual({ added: 2, skipped: 1, categories: 2 });
    const yaourt = (await findItemByBarcode(ctx, "6130760001277"))!;
    expect(yaourt).toMatchObject({ name_fr: "Yaourt Soummam 170 g", name_ar: "ياغورت Soummam 170 غ", price: 0, kind: "product", active: 1 });
    expect(isUnpriced(yaourt)).toBe(true);
    expect((await findItemByBarcode(ctx, "6130002003755"))!.price).toBe(120);
    expect(await findItemByBarcode(ctx, "6130000000000")).toBeUndefined();

    // Loading again adds nothing and reuses the shelves.
    const again = await loadStarterCatalog(ctx, owner, data, { categories: ["dairy", "drinks"] });
    expect(again).toEqual({ added: 0, skipped: 3, categories: 0 });
    expect((await listCategories(ctx)).filter((c) => c.name_fr === "Boissons et jus")).toHaveLength(1);
    expect(starterProduct(data, "6130002003755")?.category.key).toBe("drinks");
    expect(starterProduct(data, "123")).toBeNull();
  });

  it("ships a clean grocery list: valid barcodes, both names, no duplicates", async () => {
    const g = grocery as StarterCatalog;
    expect(g.items.length).toBeGreaterThan(3000);
    const codes = new Set<string>();
    for (const [code, fr, ar, cat] of g.items) {
      expect(code).toMatch(/^(\d{8}|\d{12,13})$/);
      expect(codes.has(code)).toBe(false);
      codes.add(code);
      expect(fr.trim().length).toBeGreaterThan(1);
      expect(ar.trim().length).toBeGreaterThan(1);
      expect(g.categories[cat]).toBeDefined();
    }
    // The whole list loads in one go.
    const { ctx, owner } = await barbershop();
    const res = await loadStarterCatalog(ctx, owner, g);
    expect(res.added).toBe(g.items.length);
  });
});
