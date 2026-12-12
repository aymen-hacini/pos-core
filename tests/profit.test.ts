import { describe, expect, it } from "vitest";
import { profitByDay, profitByItem, profitSummary } from "../src/core/profit";
import { createSale, refundSale } from "../src/core/sales";
import { openShift } from "../src/core/shifts";
import { adjustStock, restock } from "../src/modules/inventory";
import { barbershop } from "./support/fixture";

describe("profit view", () => {
  it("uses the cost at the time of sale, shares discounts out, follows refunds and counts losses", async () => {
    const { ctx, db, owner, byFr } = await barbershop();
    await openShift(ctx, owner, 0);
    const gel = byFr("Gel coiffant"); // 350
    const after = byFr("Après-rasage"); // 600
    await restock(ctx, owner, { itemId: gel.id, qty: 10, unitCost: 200 });
    // 2 gels (700, cost 400) + 1 after-shave with no cost (600); 130 off the ticket.
    const sale = await createSale(ctx, owner, { lines: [{ itemId: gel.id, qty: 2 }, { itemId: after.id, qty: 1 }], discount: 130, payments: [{ method: "cash", amount: 1170 }] });
    // The cost goes up later: the sale keeps the old cost.
    await restock(ctx, owner, { itemId: gel.id, qty: 1, unitCost: 300 });
    const today = (await db.select<{ d: string }>("SELECT business_date AS d FROM sale"))[0]!.d;

    const items = await profitByItem(db, today, today);
    const g = items.find((r) => r.key === gel.id)!;
    expect(g).toMatchObject({ qty: 2, revenue: 630, cost: 400, margin: 230, noCostRevenue: 0 });
    expect(items.find((r) => r.key === after.id)).toMatchObject({ revenue: 540, noCostRevenue: 540, margin: 0 });

    let s = await profitSummary(db, today, today);
    expect(s).toMatchObject({ revenue: 1170, cost: 400, margin: 230, itemsWithoutCost: 1, marginPct: 36.5 });

    // Refund one gel: revenue and cost come back at the sale's values.
    const line = (await db.select<{ id: string }>("SELECT id FROM sale_line WHERE sale_id = ? AND item_id = ?", [sale.id, gel.id]))[0]!;
    await refundSale(ctx, owner, { saleId: sale.id, lines: [{ saleLineId: line.id, qty: 1 }], method: "cash", reason: "test" });
    s = await profitSummary(db, today, today);
    expect(s.cost).toBe(200);
    expect((await profitByDay(db, today, today))[0]).toMatchObject({ key: today, cost: 200 });

    await adjustStock(ctx, owner, { itemId: gel.id, delta: -2, reason: "cassé" });
    expect((await profitSummary(db, today, today)).losses).toBe(600);
  });
});
