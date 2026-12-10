import { describe, expect, it } from "vitest";
import { createSale } from "../src/core/sales";
import { getOpenShift, openShift } from "../src/core/shifts";
import { getLocalDevice, listDevices, registerDevice } from "../src/core/shop";
import { barbershop } from "./support/fixture";

describe("several tills on one database", () => {
  it("a paired till has its own row, shift and sale numbers", async () => {
    const { ctx, owner, cashier, barberA, byFr } = await barbershop();
    const b = await registerDevice(ctx, "  Caisse 2 ");
    expect(b).toMatchObject({ name: "Caisse 2", code: "B", is_primary: 0 });
    const ctxB = { ...ctx, deviceId: b.id };
    expect((await getLocalDevice(ctxB)).code).toBe("B");
    expect((await getLocalDevice(ctx)).code).toBe("A");

    await openShift(ctx, owner, 1000);
    expect(await getOpenShift(ctxB)).toBeUndefined();
    await openShift(ctxB, cashier, 500);

    const line = { itemId: byFr("Coupe homme").id, qty: 1, staffId: barberA };
    const a1 = await createSale(ctx, owner, { lines: [line], payments: [{ method: "cash", amount: 400 }] });
    const b1 = await createSale(ctxB, cashier, { lines: [line], payments: [{ method: "cash", amount: 400 }] });
    expect(a1.number).toMatch(/^A-\d{8}-0001$/);
    expect(b1.number).toMatch(/^B-\d{8}-0001$/);
    expect(a1.number).not.toBe(b1.number);

    expect((await registerDevice(ctx, "Caisse 3")).code).toBe("C");
    expect((await listDevices(ctx)).map((d) => d.code)).toEqual(["A", "B", "C"]);
    await expect(registerDevice(ctx, "  ")).rejects.toMatchObject({ code: "device_name_required" });
  });
});
