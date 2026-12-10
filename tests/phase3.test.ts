import { describe, expect, it } from "vitest";
import { findItemByBarcode, listItems, saveItem } from "../src/core/catalog";
import { scalar } from "../src/core/db/types";
import { getItemPhoto, photoMap, setItemPhoto } from "../src/core/photos";
import { gs1CheckDigit, isValidGs1, nextInternalBarcode, normalizeBarcode } from "../src/modules/barcode";
import { closeTab, cycleTab, finishTab, MAX_TABS, openTab, switchTab, updateActive, type TabState } from "../src/modules/tabs";
import {
  addNumberedTables, countTables, deleteTable, freeTable, listTables, reserveTable, saveTable, seatTable,
} from "../src/modules/tables";
import { barbershop } from "./support/fixture";

async function rejects(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toMatchObject({ code });
}

const PIXEL = "data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==";

describe("product photos", () => {
  it("stores one thumbnail per item, replaces and removes it", async () => {
    const { ctx, db, owner, byFr } = await barbershop();
    const gel = byFr("Gel coiffant");
    await setItemPhoto(ctx, owner, gel.id, PIXEL);
    await setItemPhoto(ctx, owner, gel.id, PIXEL.replace("webp", "png"));
    expect(await getItemPhoto(db, gel.id)).toMatch(/^data:image\/png/);
    expect((await photoMap(db)).size).toBe(1);
    await setItemPhoto(ctx, owner, gel.id, null);
    expect(await getItemPhoto(db, gel.id)).toBeNull();
    expect(await scalar(db, "SELECT COUNT(*) FROM audit_log WHERE action = 'item.photo_remove'")).toBe(1);
  });

  it("refuses anything that is not a small image, and cashiers", async () => {
    const { ctx, owner, cashier, byFr } = await barbershop();
    const gel = byFr("Gel coiffant");
    await rejects(setItemPhoto(ctx, owner, gel.id, "data:text/html;base64,PGgxPg=="), "invalid_photo");
    await rejects(setItemPhoto(ctx, owner, gel.id, `data:image/jpeg;base64,${"A".repeat(400_000)}`), "invalid_photo");
    await rejects(setItemPhoto(ctx, cashier, gel.id, PIXEL), "forbidden");
  });

  it("hides photos of deleted items", async () => {
    const { ctx, db, owner, byFr } = await barbershop();
    const gel = byFr("Gel coiffant");
    await setItemPhoto(ctx, owner, gel.id, PIXEL);
    await db.execute("UPDATE item SET deleted_at = '2026-12-09' WHERE id = ?", [gel.id]);
    expect((await photoMap(db)).size).toBe(0);
  });
});

describe("barcodes", () => {
  it("checks GS1 check digits", () => {
    expect(gs1CheckDigit("400638133393")).toBe(1);
    expect(isValidGs1("4006381333931")).toBe(true);
    expect(isValidGs1("4006381333932")).toBe(false);
    expect(isValidGs1("96385074")).toBe(true);
    expect(isValidGs1("ABC123")).toBe(false);
    expect(normalizeBarcode(" 613 0000\t000009\n")).toBe("6130000000009");
  });

  it("finds by scan, searches by the first digits, and refuses a duplicate", async () => {
    const { ctx, owner } = await barbershop();
    const id = await saveItem(ctx, owner, { category_id: null, name_ar: "حليب", name_fr: "Lait", kind: "product", price: 120, barcode: "6130000000009" });
    expect((await findItemByBarcode(ctx, "6130000000009"))?.id).toBe(id);
    expect(await findItemByBarcode(ctx, "0000")).toBeUndefined();
    expect((await listItems(ctx, { search: "613000" })).map((i) => i.id)).toEqual([id]);
    await rejects(saveItem(ctx, owner, { category_id: null, name_ar: "", name_fr: "Lait 2", kind: "product", price: 1, barcode: "6130000000009" }), "barcode_taken");
    // Saving the same item again with its own code is fine.
    await saveItem(ctx, owner, { id, category_id: null, name_ar: "حليب", name_fr: "Lait", kind: "product", price: 130, barcode: "6130000000009" });
  });

  it("hands out in-store codes in sequence with a valid check digit", async () => {
    const { ctx, db, owner } = await barbershop();
    const first = await nextInternalBarcode(db);
    expect(first).toBe("2000000000015");
    expect(isValidGs1(first)).toBe(true);
    await saveItem(ctx, owner, { category_id: null, name_ar: "", name_fr: "Olives", kind: "product", price: 400, barcode: first });
    expect(await nextInternalBarcode(db)).toBe("2000000000022");
  });
});

describe("checkout tabs", () => {
  const s0: TabState<string> = { tabs: ["a"], active: 0 };
  it("opens, switches, cycles and closes", () => {
    let s = openTab(openTab(s0, "b"), "c");
    expect(s).toEqual({ tabs: ["a", "b", "c"], active: 2 });
    expect(cycleTab(s).active).toBe(0);
    expect(cycleTab(s, -1).active).toBe(1);
    s = switchTab(s, 1);
    s = updateActive(s, (c) => c + "!");
    expect(s.tabs).toEqual(["a", "b!", "c"]);
    expect(closeTab(s, 0, "")).toEqual({ tabs: ["b!", "c"], active: 0 });
    expect(closeTab(s, 2, "")).toEqual({ tabs: ["a", "b!"], active: 1 });
    expect(closeTab(s, 1, "")).toEqual({ tabs: ["a", "c"], active: 1 });
  });
  it("keeps one empty tab after the last sale and caps the count", () => {
    expect(finishTab({ tabs: ["paid"], active: 0 }, "")).toEqual({ tabs: [""], active: 0 });
    let s = s0;
    for (let i = 0; i < 20; i++) s = openTab(s, String(i));
    expect(s.tabs.length).toBe(MAX_TABS);
  });
});

describe("tables", () => {
  it("sets up a floor and counts free, occupied and reserved", async () => {
    const { ctx, owner, cashier } = await barbershop();
    expect(await addNumberedTables(ctx, owner, 6)).toBe(6);
    await saveTable(ctx, owner, { name: "Terrasse 1", seats: 2, area: "Terrasse" });
    const tables = await listTables(ctx);
    expect(tables.map((t) => t.name)).toEqual(["1", "2", "3", "4", "5", "6", "Terrasse 1"]);
    await seatTable(ctx, cashier, tables[0]!.id);
    await reserveTable(ctx, cashier, tables[1]!.id, { name: "Karim", phone: "0550", at: "20:30" });
    expect(countTables(await listTables(ctx))).toEqual({ free: 5, occupied: 1, reserved: 1, total: 7 });
    // Adding more continues the numbering.
    await addNumberedTables(ctx, owner, 2);
    expect((await listTables(ctx)).map((t) => t.name)).toContain("8");
  });

  it("follows the service: reserved -> seated -> free, and guards bad moves", async () => {
    const { ctx, owner, cashier } = await barbershop();
    const id = await saveTable(ctx, owner, { name: "A", seats: 4 });
    const r = await reserveTable(ctx, cashier, id, { name: "Samia", at: "13:00" });
    expect(r).toMatchObject({ status: "reserved", reserved_name: "Samia", reserved_at: "13:00" });
    const seated = await seatTable(ctx, cashier, id);
    expect(seated).toMatchObject({ status: "occupied", reserved_name: "" });
    await rejects(reserveTable(ctx, cashier, id, { name: "X" }), "table_occupied");
    await rejects(deleteTable(ctx, owner, id), "table_occupied");
    await seatTable(ctx, cashier, id); // already seated: no-op
    expect((await freeTable(ctx, cashier, id)).status).toBe("free");
    await deleteTable(ctx, owner, id);
    expect(await listTables(ctx)).toEqual([]);
  });

  it("only managers change the floor, and names are unique", async () => {
    const { ctx, owner, cashier } = await barbershop();
    await rejects(saveTable(ctx, cashier, { name: "1", seats: 2 }), "forbidden");
    await saveTable(ctx, owner, { name: "1", seats: 2 });
    await rejects(saveTable(ctx, owner, { name: "1", seats: 2 }), "table_name_taken");
    await rejects(saveTable(ctx, owner, { name: "2", seats: 0 }), "invalid_qty");
  });
});
