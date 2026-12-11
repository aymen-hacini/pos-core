import { describe, expect, it } from "vitest";
import type { PosContext } from "../src/core/context";
import { migrate } from "../src/core/db/migrate";
import { setModuleEnabled } from "../src/core/modules";
import { createSale } from "../src/core/sales";
import { openShift } from "../src/core/shifts";
import { MemoryCloud, syncOnce } from "../src/core/sync/engine";
import { enableTracking, installSyncTriggers, listConflicts, pendingCount } from "../src/core/sync/local";
import { registry } from "../src/modules";
import { listQuotes, saveQuote } from "../src/modules/quotes";
import { barbershop, FakeClock } from "./support/fixture";
import { openNodeDb } from "./support/node-db";

const iso = () => new Date().toISOString();

/** Main till: an existing shop going to the cloud. Second till: a fresh install joining it. */
async function twoTills() {
  const cloud = new MemoryCloud();
  const a = await barbershop();
  await setModuleEnabled(a.db, "quotes", true, iso());
  await installSyncTriggers(a.db);
  await enableTracking(a.db, true);
  await syncOnce(a.db, cloud.forDevice("A"), iso);

  const db = openNodeDb();
  const clock = new FakeClock();
  await migrate(db, registry);
  await installSyncTriggers(db);
  await enableTracking(db, false);
  await syncOnce(db, cloud.forDevice("B"), iso);
  // Joining gives the new till its own row, with the code the cloud handed out.
  await db.execute(
    "INSERT INTO device (id, name, code, is_primary, is_local, created_at, updated_at) VALUES ('dev-b', 'Caisse 2', 'B', 0, 1, ?, ?)",
    [iso(), iso()],
  );
  const b = { db, clock, ctx: { db, registry, clock } as PosContext };
  return { cloud, a, b, owner: a.owner, byFr: a.byFr };
}

const count = async (db: PosContext["db"], sql: string) => (await db.select<{ n: number }>(sql))[0]!.n;

describe("cloud sync", () => {
  it("copies the shop to a new till and keeps both in step", async () => {
    const { cloud, a, b, owner, byFr } = await twoTills();
    const syncA = () => syncOnce(a.db, cloud.forDevice("A"), iso);
    const syncB = () => syncOnce(b.db, cloud.forDevice("B"), iso);

    // The joining till has the shop, staff and catalogue, and nothing left to send.
    expect(await count(b.db, "SELECT COUNT(*) AS n FROM staff")).toBe(4);
    expect(await count(b.db, "SELECT COUNT(*) AS n FROM item")).toBe(await count(a.db, "SELECT COUNT(*) AS n FROM item"));
    expect((await b.db.select<{ name: string }>("SELECT name FROM shop"))[0]!.name).toBe("Salon Test");
    expect(await count(b.db, "SELECT COUNT(*) AS n FROM device")).toBe(2);
    expect(await count(b.db, "SELECT COUNT(*) AS n FROM device WHERE is_local = 1")).toBe(1);

    // Both tills sell while offline.
    await openShift(a.ctx, owner, 1000);
    await openShift(b.ctx, owner, 500);
    const cut = byFr("Gel coiffant");
    const sa = await createSale(a.ctx, owner, { lines: [{ itemId: cut.id, qty: 1 }], payments: [{ method: "cash", amount: cut.price }] });
    const sb = await createSale(b.ctx, owner, { lines: [{ itemId: cut.id, qty: 2 }], payments: [{ method: "cash", amount: cut.price * 2 }] });
    expect(sa.number.startsWith("A")).toBe(true);
    expect(sb.number.startsWith("B")).toBe(true);

    // The price changes on one till and the name on the other: the later write of the row wins.
    await a.db.execute("UPDATE item SET price = 900 WHERE id = ?", [cut.id]);
    await syncA();
    await syncB();
    await syncA();

    for (const db of [a.db, b.db]) {
      expect(await count(db, "SELECT COUNT(*) AS n FROM sale")).toBe(2);
      expect(await count(db, "SELECT COUNT(*) AS n FROM sale_line")).toBe(2);
      expect(await count(db, "SELECT COUNT(*) AS n FROM shift")).toBe(2);
      expect(await count(db, "SELECT price AS n FROM item WHERE id = '" + cut.id + "'")).toBe(900);
      expect(await pendingCount(db)).toBe(0);
    }
    // The second till's device row is shared, without the "this is me" flag.
    expect(await count(a.db, "SELECT COUNT(*) AS n FROM device WHERE is_local = 1")).toBe(1);
    expect(await count(a.db, "SELECT COUNT(*) AS n FROM device WHERE code = 'B' AND is_local = 0")).toBe(1);

    // A void on one till reaches the other.
    const { voidSale } = await import("../src/core/sales");
    await voidSale(b.ctx, owner, sb.id, "erreur");
    await syncB();
    await syncA();
    expect((await a.db.select<{ status: string }>("SELECT status FROM sale WHERE id = ?", [sb.id]))[0]!.status).toBe("voided");
    expect(await listConflicts(a.db)).toEqual([]);
    expect(await listConflicts(b.db)).toEqual([]);
  });

  it("gives a clashing document number to the one made second", async () => {
    const { cloud, a, b, owner, byFr } = await twoTills();
    const gel = byFr("Gel coiffant");
    const line = { itemId: gel.id, name_fr: gel.name_fr, name_ar: gel.name_ar, qty: 1, unitPrice: 350 };
    // Both tills are offline and both make "quote 1"; the main till's is older.
    const qa = await saveQuote(a.ctx, owner, { kind: "quote", clientName: "Older", lines: [line] });
    a.clock.advance(1000);
    b.clock.t = new Date(a.clock.t.getTime() + 60_000);
    const qb = await saveQuote(b.ctx, owner, { kind: "quote", clientName: "Newer", lines: [line] });
    expect(qa.number).toBe(1);
    expect(qb.number).toBe(1);

    // The second till goes online first, so the cloud saw its quote first, but the older one keeps the number.
    await syncOnce(b.db, cloud.forDevice("B"), iso);
    await syncOnce(a.db, cloud.forDevice("A"), iso);
    await syncOnce(b.db, cloud.forDevice("B"), iso);
    await syncOnce(a.db, cloud.forDevice("A"), iso);

    for (const ctx of [a.ctx, b.ctx]) {
      const qs = await listQuotes(ctx, {});
      expect(qs.map((q) => [q.client_name, q.number]).sort()).toEqual([["Newer", 2], ["Older", 1]]);
    }
    expect(await pendingCount(a.db)).toBe(0);
    expect(await pendingCount(b.db)).toBe(0);
  });

  it("tracks nothing until sync is switched on", async () => {
    const f = await barbershop();
    await installSyncTriggers(f.db);
    await openShift(f.ctx, f.owner, 0);
    expect(await pendingCount(f.db)).toBe(0);
    await enableTracking(f.db, true);
    expect(await pendingCount(f.db)).toBeGreaterThan(20);
  });
});

describe("cloud connection", () => {
  /** A stand-in for Supabase: Auth plus the pos_* functions, backed by MemoryCloud. */
  function fakeSupabase() {
    const cloud = new MemoryCloud();
    const shops = new Map<string, { name: string; business_type: string }>();
    const devices = new Map<string, string>();
    const calls: string[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname + new URL(url).search;
      const body = JSON.parse(String(init.body));
      calls.push(path);
      const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
      if (path.startsWith("/auth/v1/token")) {
        if (body.password !== "secret-pass") return new Response(JSON.stringify({ error_code: "invalid_credentials", msg: "Invalid login credentials" }), { status: 400 });
        return ok({ access_token: "at", refresh_token: "rt", expires_in: 3600 });
      }
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer at");
      const fn = path.replace("/rest/v1/rpc/", "");
      if (fn === "pos_register_shop") { shops.set(body.p_shop, { name: body.p_name, business_type: body.p_business_type }); return ok(null); }
      if (fn === "pos_my_shops") return ok([...shops].map(([id, s]) => ({ id, ...s, expires_at: "2099-01-01", max_devices: 3, devices: devices.size })));
      if (fn === "pos_register_device") {
        if (!devices.has(body.p_device)) {
          const used = new Set(devices.values());
          devices.set(body.p_device, body.p_code && !used.has(body.p_code) ? body.p_code : [..."ABCDEFGH"].find((c) => !used.has(c))!);
        }
        return ok(devices.get(body.p_device));
      }
      if (fn === "pos_push") { await cloud.forDevice(body.p_device).push(body.p_rows); return ok(1); }
      if (fn === "pos_pull") return ok(await cloud.forDevice(body.p_device).pull(body.p_after, body.p_limit));
      throw new Error("unexpected " + path);
    }) as unknown as typeof fetch;
    return { fetchFn, calls, cloud };
  }

  it("connects a shop, then a fresh PC joins it", async () => {
    const { cloudClient, connectThisShop, joinShop, getCloudSettings, runSync } = await import("../src/core/sync/cloud");
    const sb = fakeSupabase();
    const server = { url: "https://demo.supabase.co", anonKey: "public-anon-key-for-tests" };

    const a = await barbershop();
    const ca = await cloudClient(a.ctx, server, sb.fetchFn);
    await expect(ca.signIn("owner@example.com", "wrong")).rejects.toMatchObject({ code: "invalid_credentials" });
    await ca.signIn("owner@example.com", "secret-pass");
    const first = await connectThisShop(a.ctx, ca);
    expect(first.pushed).toBeGreaterThan(20);
    expect((await getCloudSettings(a.ctx)).session?.refreshToken).toBe("rt");

    const db = openNodeDb();
    await migrate(db, registry);
    const bctx: PosContext = { db, registry, clock: new FakeClock() };
    const cb = await cloudClient(bctx, server, sb.fetchFn);
    await cb.signIn("owner@example.com", "secret-pass");
    const shops = await cb.myShops();
    expect(shops.map((s) => s.name)).toEqual(["Salon Test"]);
    await joinShop(bctx, cb, shops[0]!.id, "Caisse 2");
    const mine = (await db.select<{ code: string }>("SELECT code FROM device WHERE is_local = 1"))[0]!;
    expect(mine.code).toBe("B");
    expect(await count(db, "SELECT COUNT(*) AS n FROM staff")).toBe(4);

    // The main till learns about the new till.
    await runSync(a.ctx, ca);
    expect(await count(a.db, "SELECT COUNT(*) AS n FROM device")).toBe(2);
  });
});
