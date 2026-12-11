import { describe, expect, it } from "vitest";
import { saveItem } from "../src/core/catalog";
import {
  deleteOptionGroup, itemOptionGroups, itemOptionsMap, listOptionGroups, optionName, saveOptionGroup, setItemOptionGroups,
} from "../src/core/options";
import { createSale, getSale, refundSale } from "../src/core/sales";
import { openShift } from "../src/core/shifts";
import { setWeighed } from "../src/core/weight";
import { barbershop } from "./support/fixture";

async function snackBar() {
  const f = await barbershop();
  await openShift(f.ctx, f.owner, 1000);
  const burger = await saveItem(f.ctx, f.owner, { category_id: null, name_ar: "برغر", name_fr: "Burger", kind: "product", price: 400 });
  const size = await saveOptionGroup(f.ctx, f.owner, {
    name_ar: "الحجم", name_fr: "Taille", min_select: 1, max_select: 1,
    choices: [{ name_ar: "عادي", name_fr: "Normal", price: 0 }, { name_ar: "كبير", name_fr: "Grand", price: 150 }],
  });
  const extras = await saveOptionGroup(f.ctx, f.owner, {
    name_ar: "إضافات", name_fr: "Suppléments", min_select: 0, max_select: 0,
    choices: [{ name_ar: "جبن", name_fr: "Fromage", price: 50 }, { name_ar: "بدون بصل", name_fr: "Sans oignon", price: 0 }, { name_ar: "بيض", name_fr: "Œuf", price: 40 }],
  });
  await setItemOptionGroups(f.ctx, f.owner, burger, [size, extras]);
  const groups = await itemOptionGroups(f.db, burger);
  const choice = (fr: string) => groups.flatMap((g) => g.choices).find((c) => c.name_fr === fr)!.id;
  return { ...f, burger, size, extras, choice };
}

describe("options and extras", () => {
  it("adds the options' prices to the line and keeps a snapshot", async () => {
    const { ctx, owner, burger, choice } = await snackBar();
    expect((await itemOptionsMap(ctx)).get(burger)).toHaveLength(2);
    const s = await createSale(ctx, owner, {
      lines: [{ itemId: burger, qty: 2, options: [choice("Grand"), choice("Fromage"), choice("Sans oignon")] }],
      payments: [{ method: "cash", amount: 1200 }],
    });
    const line = (await getSale(ctx, s.id))!.lines[0]!;
    expect(line).toMatchObject({ qty: 2, list_price: 600, unit_price: 600, line_total: 1200 });
    expect(line.options.map((o) => optionName(o.name, "fr"))).toEqual(["Grand", "Fromage", "Sans oignon"]);
    expect(optionName(line.options[0]!.name, "ar")).toBe("كبير");
    expect(optionName(line.options[0]!.group, "fr")).toBe("Taille");

    // A refund line shows the options of the line it gives back.
    const r = await refundSale(ctx, owner, { saleId: s.id, lines: [{ saleLineId: line.id, qty: 1 }], method: "cash", reason: "erreur" });
    const refund = (await getSale(ctx, r.id))!;
    expect(refund.total).toBe(-600);
    expect(refund.lines[0]!.options).toHaveLength(3);
  });

  it("enforces each group's min and max and the item's groups", async () => {
    const { ctx, owner, burger, choice } = await snackBar();
    const pay = (amount: number) => [{ method: "cash" as const, amount }];
    await expect(createSale(ctx, owner, { lines: [{ itemId: burger, qty: 1 }], payments: pay(400) })).rejects.toMatchObject({ code: "options_required" });
    await expect(createSale(ctx, owner, { lines: [{ itemId: burger, qty: 1, options: [choice("Normal"), choice("Grand")] }], payments: pay(550) }))
      .rejects.toMatchObject({ code: "too_many_options" });
    await expect(createSale(ctx, owner, { lines: [{ itemId: burger, qty: 1, options: [choice("Normal"), "nope"] }], payments: pay(400) }))
      .rejects.toMatchObject({ code: "invalid_options" });
    const cola = await saveItem(ctx, owner, { category_id: null, name_ar: "كولا", name_fr: "Cola", kind: "product", price: 100 });
    await expect(createSale(ctx, owner, { lines: [{ itemId: cola, qty: 1, options: [choice("Grand")] }], payments: pay(250) }))
      .rejects.toMatchObject({ code: "options_not_for_item" });
    const ok = await createSale(ctx, owner, { lines: [{ itemId: burger, qty: 1, options: [choice("Normal")] }], payments: pay(400) });
    expect(ok.number).toBeTruthy();
  });

  it("edits groups without changing past sales, and refuses options on weighed goods", async () => {
    const { ctx, owner, burger, size, choice } = await snackBar();
    const s = await createSale(ctx, owner, { lines: [{ itemId: burger, qty: 1, options: [choice("Grand")] }], payments: [{ method: "cash", amount: 550 }] });
    const g = (await listOptionGroups(ctx)).find((x) => x.id === size)!;
    await saveOptionGroup(ctx, owner, { ...g, choices: g.choices.map((c) => ({ ...c, price: c.price ? 200 : 0 })) });
    expect((await itemOptionGroups(ctx.db, burger))[0]!.choices[1]!.price).toBe(200);
    expect((await getSale(ctx, s.id))!.lines[0]!.options[0]!.price).toBe(150);

    await expect(saveOptionGroup(ctx, owner, { name_ar: "", name_fr: "X", min_select: 2, max_select: 1, choices: [{ name_ar: "", name_fr: "a", price: 0 }] }))
      .rejects.toMatchObject({ code: "invalid_option_limits" });
    await expect(saveOptionGroup(ctx, owner, { name_ar: "", name_fr: "X", min_select: 0, max_select: 1, choices: [] }))
      .rejects.toMatchObject({ code: "option_choices_required" });

    await deleteOptionGroup(ctx, owner, size);
    expect(await itemOptionGroups(ctx.db, burger)).toHaveLength(1);

    const tomato = await saveItem(ctx, owner, { category_id: null, name_ar: "طماطم", name_fr: "Tomates", kind: "product", price: 120 });
    await setWeighed(ctx, owner, tomato, { weighed: true, plu: "" });
    const extras = (await listOptionGroups(ctx))[0]!.id;
    await expect(setItemOptionGroups(ctx, owner, tomato, [extras])).rejects.toMatchObject({ code: "options_not_for_weighed" });
  });
});

describe("preset options", () => {
  it("links every starter group to items of its own preset", async () => {
    const { PRESETS } = await import("../src/core/presets");
    for (const p of Object.values(PRESETS)) {
      const names = p.categories.flatMap((c) => c.items.map((i) => i.name_fr));
      for (const g of p.optionGroups ?? []) {
        for (const item of g.items) expect(names, `${p.type}/${g.name_fr}: ${item}`).toContain(item);
        expect(g.max === 0 || g.max >= g.min).toBe(true);
      }
    }
  });

  it("seeds the restaurant's sauces and sizes at setup", async () => {
    const { openNodeDb } = await import("./support/node-db");
    const { migrate } = await import("../src/core/db/migrate");
    const { registry } = await import("../src/modules");
    const { setupShop } = await import("../src/core/shop");
    const { listItems } = await import("../src/core/catalog");
    const db = openNodeDb();
    const ctx = { db, registry, clock: { now: () => new Date(2026, 11, 9, 10) } };
    await migrate(db, registry);
    await setupShop(ctx, { shopName: "Snack", businessType: "restaurant", language: "fr", ownerName: "O", ownerPin: "1234" });
    const tacos = (await listItems(ctx)).find((i) => i.name_fr === "Tacos")!;
    expect((await itemOptionGroups(db, tacos.id)).map((g) => g.name_fr)).toEqual(["Sauces", "Suppléments", "Sans"]);
    const pizza = (await listItems(ctx)).find((i) => i.name_fr === "Pizza margherita")!;
    expect((await itemOptionGroups(db, pizza.id)).map((g) => g.name_fr)).toEqual(["Suppléments", "Taille"]);
  });
});
