/**
 * Demo shops for the tutorials. Every function here runs inside the app (see runInApp),
 * through the same business functions the screens use, so nothing on film is faked.
 */

import { NOW } from "./recorder.mjs";

/** Sets the shop up, logs the owner in and opens the drawer. */
export const shop = (type, name, o = {}) => (run) => run(async ({ store, ctx, load }, { type, name, o }) => {
  const { setupShop } = await load("core/shop.ts");
  const { createStaff, getStaff } = await load("core/staff.ts");
  const { openShift } = await load("core/shifts.ts");
  localStorage.setItem("pos.sound", "off");
  const { ownerId } = await setupShop(ctx, { shopName: name, businessType: type, language: "ar", ownerName: "كريم", ownerPin: "1234" });
  const me = { id: ownerId, role: "owner" };
  await ctx.db.execute("UPDATE shop SET phone = '0550 12 34 56', address = 'شارع ديدوش مراد، الجزائر', receipt_footer = 'شكرًا على زيارتكم'");
  const colors = ["#2563eb", "#db2777", "#16a34a"];
  for (const [i, n] of (o.staff ?? []).entries()) await createStaff(ctx, me, { name: n, role: "staff", color: colors[i % 3] });
  if (o.cashier) await createStaff(ctx, me, { name: o.cashier, role: "cashier", pin: "1111", color: "#9333ea" });
  await store.usePos.getState().refresh();
  await store.usePos.getState().login(await getStaff(ctx, ownerId));
  if (o.shift !== false) { await openShift(ctx, me, 5000); await store.usePos.getState().refreshShift(); }
}, { type, name, o });

/** More products than the starter catalogue has: [category ar, category fr, [[name ar, name fr, price], ...]]. */
export const products = (list) => (run) => run(async ({ ctx, me, load }, list) => {
  const { listCategories, saveCategory, saveItem } = await load("core/catalog.ts");
  for (const [ar, fr, items] of list) {
    const category_id = (await listCategories(ctx)).find((x) => x.name_ar === ar)?.id ?? await saveCategory(ctx, me, { name_ar: ar, name_fr: fr, color: "#0e7490" });
    for (const [name_ar, name_fr, price] of items) await saveItem(ctx, me, { name_ar, name_fr, kind: "product", price, category_id, cost: null, barcode: null, color: null, active: true });
  }
}, list);

/** A row of a table or list, by its text. */
export const row = (text) => `tbody tr:has-text("${text}")`;

/** Several seeds, one after the other. */
export const all = (...fns) => async (run, app) => { for (const f of fns) await f(run, app); };

/** Purchase cost, stock and alert level for every product: [cost ratio, quantity, alert]. */
export const stock = (o = {}) => (run) => run(async ({ ctx, me, load }, o) => {
  const { listItems } = await load("core/catalog.ts");
  const inv = await load("modules/inventory/index.ts");
  const { models } = await (await load("core/variants.ts")).variantIndex(ctx);
  let n = 0;
  for (const it of await listItems(ctx)) {
    if (it.kind !== "product" || models.has(it.id) || (o.only && !o.only.includes(it.name_fr))) continue;
    const low = (o.low ?? []).includes(it.name_fr), out = (o.out ?? []).includes(it.name_fr);
    await inv.setStockSettings(ctx, me, it.id, { track: true, minQty: o.min ?? 10 });
    if (!out) await inv.restock(ctx, me, { itemId: it.id, qty: low ? 4 : (o.qty ?? 40) + ((n * 7) % 23), unitCost: Math.max(1, Math.round((it.price * (o.ratio ?? 0.78)) / 5) * 5) });
    n++;
  }
}, o);

/** Customers: [name, phone, debt?, points?]. */
export const customers = (list) => (run) => run(async ({ ctx, me, load }, list) => {
  const c = await load("core/customers.ts");
  const loy = await load("modules/loyalty/index.ts");
  for (const [name, phone, debt, points] of list) {
    const id = await c.saveCustomer(ctx, me, { name, phone, credit_limit: 20000 });
    if (debt) await c.recordAdjustment(ctx, me, { customerId: id, amount: debt, note: "دين قديم" });
    if (points) await loy.adjustPoints(ctx, me, { customerId: id, points, note: "رصيد البداية" });
  }
}, list);

export const PEOPLE = [["أمين بوزيد", "0551 23 45 67"], ["سمير حداد", "0661 98 76 54", 3200], ["نادية قاسي", "0770 11 22 33"], ["مراد زروقي", "0555 44 33 22", 1500], ["ليلى منصوري", "0662 70 80 90"]];

/** Past days of sales, so lists and reports have something to show. */
export const history = (o = {}) => (run) => run(async ({ store, ctx, me, load }, o) => {
  const { listItems } = await load("core/catalog.ts");
  const { createSale } = await load("core/sales.ts");
  const sh = await load("core/shifts.ts");
  const { listCustomers } = await load("core/customers.ts");
  const { listStaff } = await load("core/staff.ts");
  const live = ctx.clock;
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  const { variantIndex } = await load("core/variants.ts");
  const { models } = await variantIndex(ctx);
  const items = (await listItems(ctx)).filter((i) => i.price > 0 && !models.has(i.id) && !(o.skip ?? []).includes(i.name_fr));
  const people = await listCustomers(ctx);
  const team = (await listStaff(ctx)).filter((s) => s.role === "staff");
  const open = await sh.getOpenShift(ctx);
  const sell = async (at) => {
    ctx.clock = { now: () => new Date(at) };
    const lines = [];
    for (let k = 0; k < 1 + rnd(o.lines ?? 3); k++) {
      const it = items[rnd(items.length)];
      if (lines.some((l) => l.itemId === it.id)) continue;
      lines.push({ itemId: it.id, qty: it.kind === "service" ? 1 : 1 + rnd(2), ...(it.kind === "service" && team.length ? { staffId: team[rnd(team.length)].id } : {}), price: it.price });
    }
    const step = store.usePos.getState().shop.rounding_step;
    const sub = lines.reduce((s, l) => s + l.price * l.qty, 0), total = Math.round(sub / step) * step;
    const c = people.length && rnd(3) === 0 ? people[rnd(people.length)].id : null;
    try { await createSale(ctx, me, { lines: lines.map(({ price, ...l }) => l), customerId: c, payments: [{ method: rnd(6) === 0 ? "transfer" : "cash", amount: total, tendered: total }] }); } catch (e) { if (!o.quiet && e.code !== "options_required") throw e; }
  };
  try {
    if (o.days) {
      if (open) throw new Error("history with past days needs shop(..., { shift: false })");
      const notes = (n) => [2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1].map((value) => { const count = Math.floor(n / value); n -= count * value; return { value, count }; });
      for (let d = o.days; d >= 1; d--) {
        const day = new Date(); day.setDate(day.getDate() - d); day.setHours(9, 0, 0, 0);
        ctx.clock = { now: () => new Date(day) };
        const s = await sh.openShift(ctx, me, 5000);
        const n = (o.perDay ?? 6) + rnd(4);
        for (let i = 0; i < n; i++) await sell(day.getTime() + (i + 1) * 3.6e6 * (9 / n));
        ctx.clock = { now: () => new Date(day.getTime() + 10 * 3.6e6) };
        const exp = await sh.expectedCash(ctx.db, s.id);
        await sh.closeShift(ctx, me, { counts: notes(exp - (d === 2 ? 50 : 0)) });
      }
      ctx.clock = live;
      await sh.openShift(ctx, me, 5000);
    }
    const now = Date.now();
    for (let i = o.today ?? 6; i > 0; i--) await sell(now - i * 11 * 60000);
  } finally { ctx.clock = live; }
  await store.usePos.getState().refreshShift();
}, o);

/** Any other one-off preparation. */
export const extra = (fn, arg) => (run) => run(fn, arg);
/** In a dialog: the field with this label, and the button with this text. */
export const F = (label, tag = "input") => `[role=dialog] label:has(> span.font-medium:text-matches("^${label.replace(/[()?]/g, "\\\\$&")}")) >> ${tag}`;
export const B = (text) => `[role=dialog] button:has-text("${text}")`;
export const day = (n) => { const d = new Date(NOW); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
