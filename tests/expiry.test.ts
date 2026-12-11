import { describe, expect, it } from "vitest";
import { saveItem } from "../src/core/catalog";
import { setModuleEnabled } from "../src/core/modules";
import { createSale, refundSale, voidSale } from "../src/core/sales";
import { openShift } from "../src/core/shifts";
import { addDays, daysUntil, expirySummary, isDate, itemLots, listLots, nextExpiryMap, receiveLot, writeOffLot } from "../src/modules/expiry";
import { restock, stockOnHand } from "../src/modules/inventory";
import { barbershop } from "./support/fixture";

async function shop() {
  const f = await barbershop();
  const now = new Date().toISOString();
  await setModuleEnabled(f.db, "inventory", true, now);
  await setModuleEnabled(f.db, "expiry", true, now);
  await openShift(f.ctx, f.owner, 0);
  const yogurt = await saveItem(f.ctx, f.owner, { category_id: null, name_ar: "ياغورت", name_fr: "Yaourt", kind: "product", price: 40, cost: 30 });
  return { ...f, yogurt };
}

const lineOf = async (f: Awaited<ReturnType<typeof shop>>, saleId: string) =>
  (await f.db.select<{ id: string }>("SELECT id FROM sale_line WHERE sale_id = ?", [saleId]))[0]!.id;
const remaining = async (f: Awaited<ReturnType<typeof shop>>) =>
  Object.fromEntries((await itemLots(f.db, f.yogurt)).map((l) => [l.code, l.remaining]));

describe("expiry dates and lots", () => {
  it("dates helpers", () => {
    expect(isDate("2026-02-29")).toBe(false);
    expect(isDate("2028-02-29")).toBe(true);
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(daysUntil("2026-12-10", "2026-12-11")).toBe(-1);
  });

  it("sells the lot that expires first, and puts refunds back where they came from", async () => {
    const f = await shop();
    const today = new Date(f.clock.now()).toISOString().slice(0, 10);
    await receiveLot(f.ctx, f.owner, { itemId: f.yogurt, qty: 10, expiresOn: addDays(today, 20), code: "B" });
    await receiveLot(f.ctx, f.owner, { itemId: f.yogurt, qty: 5, expiresOn: addDays(today, 3), code: "A", unitCost: 28 });
    expect(await stockOnHand(f.db, f.yogurt)).toBe(15);
    expect((await nextExpiryMap(f.db)).get(f.yogurt)).toBe(addDays(today, 3));

    const s = await createSale(f.ctx, f.owner, { lines: [{ itemId: f.yogurt, qty: 7 }], payments: [{ method: "cash", amount: 280 }] });
    expect(await remaining(f)).toEqual({ A: 0, B: 8 });
    expect((await nextExpiryMap(f.db)).get(f.yogurt)).toBe(addDays(today, 20));

    // Giving 3 back refills the lot sold last first (B), then A.
    await refundSale(f.ctx, f.owner, { saleId: s.id, lines: [{ saleLineId: await lineOf(f, s.id), qty: 3 }], method: "cash", reason: "erreur" });
    expect(await remaining(f)).toEqual({ A: 1, B: 10 });

    const s2 = await createSale(f.ctx, f.owner, { lines: [{ itemId: f.yogurt, qty: 4 }], payments: [{ method: "cash", amount: 160 }] });
    expect(await remaining(f)).toEqual({ A: 0, B: 7 });
    await voidSale(f.ctx, f.owner, s2.id, "erreur");
    expect(await remaining(f)).toEqual({ A: 1, B: 10 });

    // Selling more than the dated lots hold uses undated stock for the rest.
    await restock(f.ctx, f.owner, { itemId: f.yogurt, qty: 5 });
    await createSale(f.ctx, f.owner, { lines: [{ itemId: f.yogurt, qty: 14 }], payments: [{ method: "cash", amount: 560 }] });
    expect(await remaining(f)).toEqual({ A: 0, B: 0 });
    expect(await stockOnHand(f.db, f.yogurt)).toBe(2);
  });

  it("lists what expires soon and writes off an expired lot", async () => {
    const f = await shop();
    const today = new Date(f.clock.now()).toISOString().slice(0, 10);
    const old = await receiveLot(f.ctx, f.owner, { itemId: f.yogurt, qty: 6, expiresOn: addDays(today, 2), code: "OLD" });
    await receiveLot(f.ctx, f.owner, { itemId: f.yogurt, qty: 4, expiresOn: addDays(today, 60), code: "NEW" });
    expect((await listLots(f.ctx, { days: 7 })).map((l) => l.code)).toEqual(["OLD"]);
    expect((await listLots(f.ctx, { search: "yaou" }))).toHaveLength(2);

    f.clock.advance(3 * 86_400_000);
    expect(await expirySummary(f.ctx, 7)).toEqual({ expired: 1, soon: 0, valueAtRisk: 180 });
    await expect(writeOffLot(f.ctx, f.owner, { lotId: old, reason: " " })).rejects.toMatchObject({ code: "reason_required" });
    expect(await writeOffLot(f.ctx, f.owner, { lotId: old, reason: "Périmé" })).toBe(6);
    expect(await stockOnHand(f.db, f.yogurt)).toBe(4);
    expect(await remaining(f)).toEqual({ OLD: 0, NEW: 4 });
    await expect(writeOffLot(f.ctx, f.owner, { lotId: old, reason: "Périmé" })).rejects.toMatchObject({ code: "lot_empty" });
    await expect(receiveLot(f.ctx, f.owner, { itemId: f.yogurt, qty: 1, expiresOn: "2026-13-01" })).rejects.toMatchObject({ code: "invalid_date" });
  });
});
