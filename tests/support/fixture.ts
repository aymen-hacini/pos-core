import type { PosContext } from "../../src/core/context";
import { migrate } from "../../src/core/db/migrate";
import type { Actor } from "../../src/core/permissions";
import { setupShop } from "../../src/core/shop";
import { createStaff } from "../../src/core/staff";
import { listItems } from "../../src/core/catalog";
import { registry } from "../../src/modules";
import { openNodeDb } from "./node-db";

export class FakeClock {
  constructor(public t = new Date(2026, 11, 9, 10, 0, 0)) {}
  now() { return new Date(this.t); }
  advance(ms: number) { this.t = new Date(this.t.getTime() + ms); }
}

export async function barbershop() {
  const db = openNodeDb();
  const clock = new FakeClock();
  const ctx: PosContext = { db, registry, clock };
  await migrate(db, registry);
  const { ownerId } = await setupShop(ctx, {
    shopName: "Salon Test",
    businessType: "barbershop",
    language: "ar",
    ownerName: "Owner",
    ownerPin: "1234",
  });
  const owner: Actor = { id: ownerId, role: "owner" };
  const cashierId = await createStaff(ctx, owner, { name: "Cashier", role: "cashier", pin: "1111" });
  const cashier: Actor = { id: cashierId, role: "cashier" };
  const barberA = await createStaff(ctx, owner, { name: "Barber A", role: "staff" });
  const barberB = await createStaff(ctx, owner, { name: "Barber B", role: "staff" });
  const items = await listItems(ctx);
  const byFr = (fr: string) => {
    const it = items.find((i) => i.name_fr === fr);
    if (!it) throw new Error(`missing item ${fr}`);
    return it;
  };
  return { db, ctx, clock, owner, cashier, barberA, barberB, items, byFr };
}
