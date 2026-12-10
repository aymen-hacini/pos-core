import { describe, expect, it } from "vitest";
import { scalar } from "../src/core/db/types";
import { setModuleEnabled } from "../src/core/modules";
import { createSale, refundSale, voidSale } from "../src/core/sales";
import { openShift } from "../src/core/shifts";
import {
  adjustStock, countStock, itemMovements, listStock, lowStock, restock, setStockSettings, stockOnHand, stockStatus, stockValue,
} from "../src/modules/inventory";
import { barbershop } from "./support/fixture";

async function rejects(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toMatchObject({ code });
}

async function shopWithGel() {
  const f = await barbershop();
  const gel = f.byFr("Gel coiffant");
  await restock(f.ctx, f.owner, { itemId: gel.id, qty: 10, unitCost: 200, note: "fournisseur" });
  await setStockSettings(f.ctx, f.owner, gel.id, { track: true, minQty: 3 });
  await openShift(f.ctx, f.cashier, 0);
  return { ...f, gel };
}

describe("inventory", () => {
  it("is on for barbershops and restocking turns tracking on and sets the cost", async () => {
    const { ctx, db, gel } = await shopWithGel();
    expect(await scalar(db, "SELECT enabled FROM module_setting WHERE module_key = 'inventory'")).toBe(1);
    expect(await stockOnHand(db, gel.id)).toBe(10);
    expect(await scalar(db, "SELECT cost FROM item WHERE id = ?", [gel.id])).toBe(200);
    expect(await scalar(db, "SELECT COUNT(*) FROM audit_log WHERE action = 'item.cost_change'")).toBe(1);
    const row = (await listStock(ctx)).find((r) => r.item_id === gel.id)!;
    expect(row).toMatchObject({ qty: 10, min_qty: 3, track_stock: 1 });
  });

  it("takes stock out on a sale, and allows selling below zero", async () => {
    const { ctx, db, cashier, gel } = await shopWithGel();
    await createSale(ctx, cashier, { lines: [{ itemId: gel.id, qty: 4 }], payments: [{ method: "cash", amount: 1400 }] });
    expect(await stockOnHand(db, gel.id)).toBe(6);
    await createSale(ctx, cashier, { lines: [{ itemId: gel.id, qty: 7 }], payments: [{ method: "cash", amount: 2450 }] });
    expect(await stockOnHand(db, gel.id)).toBe(-1);
  });

  it("leaves untracked items and services alone", async () => {
    const { ctx, db, cashier, barberA, byFr } = await shopWithGel();
    await createSale(ctx, cashier, {
      lines: [{ itemId: byFr("Coupe homme").id, qty: 1, staffId: barberA }, { itemId: byFr("Après-rasage").id, qty: 1 }],
      payments: [{ method: "cash", amount: 1000 }],
    });
    expect(await scalar(db, "SELECT COUNT(*) FROM stock_movement WHERE kind = 'sale'")).toBe(0);
  });

  it("puts stock back on a void and on a partial refund", async () => {
    const { ctx, db, cashier, owner, gel } = await shopWithGel();
    const a = await createSale(ctx, cashier, { lines: [{ itemId: gel.id, qty: 2 }], payments: [{ method: "cash", amount: 700 }] });
    await voidSale(ctx, owner, a.id, "erreur");
    expect(await stockOnHand(db, gel.id)).toBe(10);

    const b = await createSale(ctx, cashier, { lines: [{ itemId: gel.id, qty: 3 }], payments: [{ method: "cash", amount: 1050 }] });
    const line = await scalar<string>(db, "SELECT id FROM sale_line WHERE sale_id = ?", [b.id]);
    await refundSale(ctx, owner, { saleId: b.id, lines: [{ saleLineId: line, qty: 1 }], method: "cash", reason: "retour" });
    expect(await stockOnHand(db, gel.id)).toBe(8);
  });

  it("does not put back stock that a sale never took out", async () => {
    const { ctx, db, cashier, owner, byFr } = await shopWithGel();
    const after = byFr("Après-rasage");
    const s = await createSale(ctx, cashier, { lines: [{ itemId: after.id, qty: 1 }], payments: [{ method: "cash", amount: 600 }] });
    await setStockSettings(ctx, owner, after.id, { track: true, minQty: 0 });
    await refundSale(ctx, owner, { saleId: s.id, method: "cash", reason: "retour" });
    expect(await stockOnHand(db, after.id)).toBe(0);
  });

  it("does nothing when the module is off", async () => {
    const { ctx, db, cashier, gel } = await shopWithGel();
    await setModuleEnabled(db, "inventory", false, new Date().toISOString());
    await createSale(ctx, cashier, { lines: [{ itemId: gel.id, qty: 1 }], payments: [{ method: "cash", amount: 350 }] });
    expect(await stockOnHand(db, gel.id)).toBe(10);
  });

  it("counts stock and adjusts with a reason, both audited", async () => {
    const { ctx, db, owner, gel } = await shopWithGel();
    expect(await countStock(ctx, owner, { itemId: gel.id, counted: 8 })).toBe(-2);
    expect(await countStock(ctx, owner, { itemId: gel.id, counted: 8 })).toBe(0);
    await rejects(adjustStock(ctx, owner, { itemId: gel.id, delta: -1, reason: " " }), "reason_required");
    await adjustStock(ctx, owner, { itemId: gel.id, delta: -1, reason: "cassé" });
    expect(await stockOnHand(db, gel.id)).toBe(7);
    expect(await scalar(db, "SELECT COUNT(*) FROM audit_log WHERE action IN ('stock.count','stock.adjust')")).toBe(2);
    const moves = await itemMovements(ctx, gel.id);
    expect(moves.map((m) => [m.kind, m.qty_delta, m.balance])).toEqual([["adjust", -1, 7], ["count", -2, 8], ["restock", 10, 10]]);
  });

  it("flags low and out of stock and values the shelf", async () => {
    const { ctx, owner, cashier, gel } = await shopWithGel();
    expect(await lowStock(ctx)).toEqual([]);
    await createSale(ctx, cashier, { lines: [{ itemId: gel.id, qty: 7 }], payments: [{ method: "cash", amount: 2450 }] });
    const low = await lowStock(ctx);
    expect(low.map((r) => [r.item_id, stockStatus(r)])).toEqual([[gel.id, "low"]]);
    expect(await stockValue(ctx)).toMatchObject({ items: 1, units: 3, costValue: 600, retailValue: 1050, missingCost: 0 });
    await adjustStock(ctx, owner, { itemId: gel.id, delta: -3, reason: "perte" });
    expect(stockStatus((await lowStock(ctx))[0]!)).toBe("out");
  });

  it("keeps the ledger append-only and limits it to products and managers", async () => {
    const { ctx, db, cashier, byFr, gel } = await shopWithGel();
    await rejects(restock(ctx, cashier, { itemId: gel.id, qty: 1 }), "forbidden");
    await rejects(restock(ctx, { id: "x", role: "owner" }, { itemId: byFr("Coupe homme").id, qty: 1 }), "stock_products_only");
    await rejects(restock(ctx, { id: "x", role: "owner" }, { itemId: gel.id, qty: 0 }), "invalid_qty");
    await expect(db.execute("UPDATE stock_movement SET qty_delta = 99")).rejects.toThrow(/append-only/);
    await expect(db.execute("DELETE FROM stock_movement")).rejects.toThrow(/append-only/);
  });
});
