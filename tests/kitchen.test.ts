import { describe, expect, it } from "vitest";
import { listItems } from "../src/core/catalog";
import { migrate } from "../src/core/db/migrate";
import { setupShop } from "../src/core/shop";
import { registry } from "../src/modules";
import {
  activeKitchenOrders, doneKitchenOrders, kitchenItems, nextStatus, sendToKitchen, setKitchenCategories, setKitchenStatus, kitchenCategories,
} from "../src/modules/kitchen";
import { openNodeDb } from "./support/node-db";
import { FakeClock } from "./support/fixture";

async function snack() {
  const db = openNodeDb();
  const clock = new FakeClock(new Date(2026, 11, 11, 12));
  const ctx = { db, registry, clock };
  await migrate(db, registry);
  const { ownerId } = await setupShop(ctx, { shopName: "Snack", businessType: "restaurant", language: "fr", ownerName: "O", ownerPin: "1234" });
  const owner = { id: ownerId, role: "owner" as const };
  const items = await listItems(ctx);
  const byFr = (n: string) => items.find((i) => i.name_fr === n)!;
  return { db, ctx, clock, owner, byFr };
}

describe("kitchen tickets", () => {
  it("knows which items go to the kitchen", async () => {
    const { db, ctx, owner, byFr } = await snack();
    const k = await kitchenItems(db);
    expect(k.has(byFr("Tacos").id)).toBe(true);
    expect(k.has(byFr("Soda").id)).toBe(false);
    await setKitchenCategories(ctx, owner, []);
    expect((await kitchenCategories(db)).size).toBe(0);
  });

  it("numbers orders per day and moves them through the stages", async () => {
    const { ctx, clock, owner, byFr } = await snack();
    const tacos = byFr("Tacos");
    const a = await sendToKitchen(ctx, owner, { label: "Table 3", lines: [{ itemId: tacos.id, name_fr: "Tacos", name_ar: "طاكوس", qty: 2, options_fr: "Harissa, Fromage" }] });
    clock.advance(60_000);
    const b = await sendToKitchen(ctx, owner, { label: "Comptoir", note: "À emporter", lines: [{ itemId: null, name_fr: "Pizza", name_ar: "بيتزا", qty: 1 }] });
    expect([a.number, b.number]).toEqual([1, 2]);
    let active = await activeKitchenOrders(ctx);
    expect(active.map((o) => o.number)).toEqual([1, 2]);
    expect(active[0]!.lines[0]).toMatchObject({ qty: 2, options_fr: "Harissa, Fromage" });

    expect(nextStatus("new")).toBe("preparing");
    expect(nextStatus("served")).toBe("served");
    await setKitchenStatus(ctx, owner, a.id, "preparing");
    await setKitchenStatus(ctx, owner, a.id, "ready");
    active = await activeKitchenOrders(ctx);
    expect(active[0]).toMatchObject({ status: "ready" });
    expect(active[0]!.ready_at).not.toBeNull();
    await setKitchenStatus(ctx, owner, a.id, "served");
    expect((await activeKitchenOrders(ctx)).map((o) => o.number)).toEqual([2]);
    expect((await doneKitchenOrders(ctx)).map((o) => o.number)).toEqual([1]);

    // A new day starts again at 1.
    clock.advance(24 * 3600_000);
    const c = await sendToKitchen(ctx, owner, { lines: [{ itemId: tacos.id, name_fr: "Tacos", name_ar: "طاكوس", qty: 1 }] });
    expect(c.number).toBe(1);
    await expect(sendToKitchen(ctx, owner, { lines: [] })).rejects.toMatchObject({ code: "empty_cart" });
    await expect(setKitchenStatus(ctx, owner, c.id, "lost" as never)).rejects.toMatchObject({ code: "invalid_status" });
  });
});
