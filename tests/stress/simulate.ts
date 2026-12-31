/**
 * A shop, simulated: sets one business up the way its owner would, then runs
 * months of trading through the same core functions the screens call, with
 * every feature that edition ships (queue, tables, kitchen, repairs, quotes,
 * pre-orders, weighed goods, sizes, serial numbers, lots, kridi, points,
 * promotions, deliveries, refunds, voids...).
 *
 * The simulator keeps its own books (drawer, kridi, sales) and compares them
 * with the app's, so a wrong figure is reported as well as a crash.
 */
import { listItems, saveItem, listCategories, type Item } from "../../src/core/catalog";
import type { PosContext } from "../../src/core/context";
import { customerBalance, getCustomer, ledger, listCustomers, recordRepayment, saveCustomer } from "../../src/core/customers";
import { migrate } from "../../src/core/db/migrate";
import { one, scalar, type Db } from "../../src/core/db/types";
import { EDITIONS, type EditionId } from "../../src/core/editions";
import { setModuleEnabled } from "../../src/core/modules";
import { DENOMINATIONS } from "../../src/core/money";
import { itemOptionsMap, listOptionGroups, type OptionGroup } from "../../src/core/options";
import type { Actor } from "../../src/core/permissions";
import type { BusinessType } from "../../src/core/presets";
import { profitByDay, profitByItem, profitSummary } from "../../src/core/profit";
import { creditOutstanding, periodReport, zReport } from "../../src/core/reports";
import { computeTotals, createSale, getSale, listSales, previewAdjustments, refundSale, voidSale, weighPrice, type PaymentInput, type SaleInput } from "../../src/core/sales";
import { serialRules } from "../../src/core/serials";
import { setupShop } from "../../src/core/shop";
import { addCashMovement, cashBreakdown, closeShift, getOpenShift, listShifts, openShift } from "../../src/core/shifts";
import { createStaff } from "../../src/core/staff";
import { loadStarterCatalog, type StarterCatalog } from "../../src/core/starter";
import { installSyncTriggers } from "../../src/core/sync/local";
import { localDate, PosError } from "../../src/core/util";
import { listAudit } from "../../src/core/audit";
import { variantIndex } from "../../src/core/variants";
import { setWeighed, weighedMap } from "../../src/core/weight";
import { registry } from "../../src/modules";
import { arriveAppointment, bookAppointment, listAppointments, setAppointmentStatus } from "../../src/modules/appointments";
import { addDays, expirySummary, listLots, nextExpiryMap, writeOffLot } from "../../src/modules/expiry";
import { adjustStock, countStock, itemMovements, listStock, lowStock, setStockSettings, stockMap, stockValue } from "../../src/modules/inventory";
import { productionPlan, reorderSuggestions } from "../../src/modules/inventory/reorder";
import { activeKitchenOrders, doneKitchenOrders, sendToKitchen, setKitchenCategories, setKitchenStatus } from "../../src/modules/kitchen";
import { loyaltyConfig, pointsBalance, pointsHistory, pointsMap, redeemable, saveProfile } from "../../src/modules/loyalty";
import { cancelPreorder, createPreorder, getPreorder, listPreorders, markPreorderPickedUp, productionList, setPreorderReady } from "../../src/modules/preorders";
import { promotionStats, savePromotion } from "../../src/modules/promotions";
import { campaignTargets } from "../../src/modules/promotions/campaigns";
import { promoIdeas, resolveIdea } from "../../src/modules/promotions/ideas";
import { addToQueue, estimateWaits, finishTicket, listQueue, serviceDurations, startServing } from "../../src/modules/queue";
import { cancelQuote, getQuote, listQuotes, markQuoteConverted, saveQuote } from "../../src/modules/quotes";
import { cancelRepair, createRepair, getRepair, listRepairs, markRepairDelivered, setRepairLines, setRepairStatus } from "../../src/modules/repairs";
import { saveRule, staffEarnings } from "../../src/modules/services";
import { listSuppliers, paySupplier, receivePurchase, saveSupplier, supplierBalance, supplierDebts, supplierLedger } from "../../src/modules/suppliers";
import { addNumberedTables, freeTable, listTables, seatTable } from "../../src/modules/tables";
import { taxOverview } from "../../src/modules/taxes";
import { scopeDates } from "../../src/core/reports";
import { FakeClock } from "../support/fixture";

/** Small seeded generator, so a failing run can be replayed exactly. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  return { next, int, chance: (p: number) => next() < p, pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]! };
}

export interface SimOptions {
  edition: EditionId;
  orders: number;
  /** Orders per day (default 250: a busy shop, so 50,000 orders are 200 days). */
  perDay?: number;
  seed?: number;
  /** Grocery starter list, to run with thousands of products. */
  starter?: StarterCatalog;
}

export interface Problem { code: string; where: string; count: number; first: string }
export interface Timing { name: string; ms: number; rows: number }

export interface SimReport {
  edition: EditionId;
  business: BusinessType;
  orders: number;
  days: number;
  counts: Record<string, number>;
  /** Anything that threw and should not have. */
  problems: Problem[];
  /** Books that do not balance. */
  mismatches: string[];
  /** Milliseconds per sale: the first and the last 500, and the slowest. */
  sale: { first: number; last: number; max: number };
  /** Milliseconds for what each screen loads, at the end of the run. */
  screens: Timing[];
  seconds: number;
}

/** Refusals that are part of normal trading (the till shows a message). */
const NORMAL = new Set(["credit_limit_exceeded", "not_enough_cash", "slot_taken", "staff_busy", "coupon_min_total", "coupon_used_up"]);

interface SoldLine { item: Item; qty: number; price: number; discount: number; override?: number; grams?: number; options?: string[]; serials?: string[]; staffId?: string | null }

export async function simulate(db: Db, opts: SimOptions): Promise<SimReport> {
  const started = performance.now();
  const edition = EDITIONS[opts.edition];
  const business = edition.business!;
  const has = (m: string) => edition.modules === "all" || edition.modules.includes(m);
  const perDay = opts.perDay ?? 250;
  const r = rng(opts.seed ?? 7);
  const clock = new FakeClock(new Date(2026, 0, 3, 8, 0, 0));
  const ctx: PosContext = { db, registry, clock };

  const counts: Record<string, number> = {};
  const count = (k: string, n = 1) => { counts[k] = (counts[k] ?? 0) + n; };
  const problems = new Map<string, Problem>();
  const mismatches: string[] = [];
  const mismatch = (s: string) => { if (mismatches.length < 50) mismatches.push(s); };
  /** Runs one action of the shop; a refusal that is not normal is a problem. */
  const act = async <T>(where: string, fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      const out = await fn();
      count(where);
      return out;
    } catch (e) {
      const code = e instanceof PosError ? e.code : `crash: ${(e as Error).message}`;
      if (NORMAL.has(code)) { count(`${where} refused (${code})`); return undefined; }
      const key = `${where}|${code}`;
      const p = problems.get(key) ?? { code, where, count: 0, first: `${clock.now().toISOString()} ${(e as Error).stack?.split("\n").slice(0, 4).join(" ")} ${JSON.stringify((e as PosError).details ?? {})}` };
      p.count++;
      problems.set(key, p);
      return undefined;
    }
  };

  // ---- Setting the shop up ----------------------------------------------------
  await migrate(db, registry);
  await installSyncTriggers(db);
  const { ownerId } = await setupShop(ctx, { shopName: `Test ${business}`, businessType: business, language: r.chance(0.5) ? "ar" : "fr", ownerName: "Owner", ownerPin: "1234" });
  const owner: Actor = { id: ownerId, role: "owner" };
  for (const m of registry.all()) await setModuleEnabled(db, m.key, has(m.key), clock.now().toISOString());
  const manager: Actor = { id: await createStaff(ctx, owner, { name: "Manager", role: "manager", pin: "2222" }), role: "manager" };
  const cashier: Actor = { id: await createStaff(ctx, owner, { name: "Cashier", role: "cashier", pin: "1111" }), role: "cashier" };
  const workers: string[] = [];
  for (const n of ["Amine", "Yacine", "Sofiane", "Walid"]) workers.push(await createStaff(ctx, owner, { name: n, role: "staff" }));

  const newItem = (o: { fr: string; ar: string; kind?: "product" | "service"; price: number; cat: string | null }) =>
    saveItem(ctx, owner, { name_fr: o.fr, name_ar: o.ar, kind: o.kind ?? "product", price: o.price, cost: null, category_id: o.cat, barcode: null, color: "#2563eb", active: true });
  const cats = await listCategories(ctx);
  const cat = (fr: string) => cats.find((c) => c.name_fr === fr)?.id ?? null;
  if (business === "butcher") {
    for (const [fr, ar, price, c] of [["Gigot", "فخذ غنم", 2600, "Agneau"], ["Côtelettes", "كوتلات", 2800, "Agneau"], ["Bifteck", "بفتيك", 2400, "Bœuf"], ["Foie", "كبدة", 3200, "Bœuf"], ["Poulet entier", "دجاج كامل", 420, "Volaille"], ["Escalope", "اسكالوب", 850, "Volaille"], ["Viande hachée", "لحم مفروم", 1800, "Haché et merguez"], ["Merguez", "مرقاز", 1500, "Haché et merguez"]] as const) {
      const id = await newItem({ fr, ar, price, cat: cat(c) });
      await setWeighed(ctx, owner, id, { weighed: true, plu: String(100 + (counts.items ?? 0)) });
      count("items");
    }
    await newItem({ fr: "Œufs (plateau)", ar: "بيض (صفيحة)", price: 480, cat: cat("Volaille") });
  }
  if (business === "repair" || business === "phone") {
    for (const [fr, ar, price] of [["Écran", "شاشة", 6500], ["Batterie", "بطارية", 2500], ["Nappe", "كابل داخلي", 800], ["Condensateur", "مكثف", 150]] as const) await newItem({ fr, ar, price, cat: cat("Pièces") });
  }
  if (business === "phone") await newItem({ fr: "Flexy", ar: "فليكسي", price: 100, kind: "service", cat: cat("Flexy et recharges") });
  if (opts.starter && has("barcode") && business === "grocery") await loadStarterCatalog(ctx, owner, opts.starter);

  // Prices, costs, minimum levels: 200 products at a time in one transaction, as an import would.
  const variants = await variantIndex(ctx);
  for (const it of await listItems(ctx)) {
    if (variants.models.has(it.id) || it.kind !== "product") continue;
    const price = it.price || r.int(4, 120) * 5;
    await db.execute("UPDATE item SET price = ?, cost = ? WHERE id = ?", [price, Math.max(1, Math.round(price * (0.55 + r.next() * 0.3))), it.id]);
    if (has("inventory") && r.chance(0.9)) await setStockSettings(ctx, owner, it.id, { track: true, minQty: r.int(2, 12) });
  }
  const items = await listItems(ctx);
  const weighed = await weighedMap(ctx);
  const rules = await serialRules(ctx);
  const parentOf = new Map((await db.select<{ item_id: string; parent_id: string }>("SELECT item_id, parent_id FROM item_variant")).map((v) => [v.item_id, v.parent_id]));
  const needsSerial = (id: string) => rules.has(id) || rules.has(parentOf.get(id) ?? "");
  const groups = new Map((await listOptionGroups(ctx)).map((g) => [g.id, g]));
  const itemGroups = await itemOptionsMap(ctx);
  const sellable = items.filter((i) => !variants.models.has(i.id));
  // A few products make most of the sales.
  const popular = sellable.filter((_, i) => i < 40);
  const tracked = new Set(sellable.filter((i) => i.track_stock === 1).map((i) => i.id));
  const byId = new Map(sellable.map((i) => [i.id, i]));

  const customers: string[] = [];
  for (let i = 0; i < 400; i++) {
    const id = await saveCustomer(ctx, owner, { name: `Client ${i}`, phone: `05${String(50000000 + i * 7919).slice(0, 8)}`, credit_limit: r.chance(0.3) ? r.int(5, 60) * 1000 : null });
    if (has("loyalty") && r.chance(0.5)) await saveProfile(ctx, id, { birthday: `${String(r.int(1, 12)).padStart(2, "0")}-${String(r.int(1, 28)).padStart(2, "0")}`, marketingOk: r.chance(0.9) });
    customers.push(id);
  }
  /** The simulator's own kridi book. */
  const kridi = new Map<string, number>(customers.map((c) => [c, 0]));
  const owe = (c: string, n: number) => kridi.set(c, (kridi.get(c) ?? 0) + n);

  const suppliers: string[] = [];
  if (has("suppliers")) for (const n of ["Grossiste Nord", "Grossiste Sud", "Import DZ"]) suppliers.push(await saveSupplier(ctx, owner, { name: n, phone: "0550000000", termsDays: r.int(0, 45) }));
  const coupons: string[] = [];
  if (has("promotions")) {
    for (const idea of promoIdeas(business)) {
      await act("promotion", () => savePromotion(ctx, owner, { name_fr: idea.name_fr, name_ar: idea.name_ar, kind: idea.kind, rule: resolveIdea(idea, items, cats), code: idea.code ?? null, max_uses: idea.kind === "coupon" ? 200 : null }));
      if (idea.code) coupons.push(idea.code);
    }
  }
  if (has("services")) {
    await saveRule(ctx, owner, { staff_id: null, item_id: null, category_id: null, type: "percent", value: 40 });
    await saveRule(ctx, owner, { staff_id: workers[0]!, item_id: null, category_id: null, type: "percent", value: 50 });
  }
  if (has("tables")) await addNumberedTables(ctx, owner, 14);
  const kitchenCats = new Set<string>();
  if (has("kitchen")) {
    for (const c of cats.slice(0, 2)) kitchenCats.add(c.id);
    await setKitchenCategories(ctx, owner, [...kitchenCats]);
  }
  const cfg = await loyaltyConfig(db);

  // ---- Deliveries ---------------------------------------------------------------
  const deliver = async (lines: { itemId: string; qty: number }[]) => {
    for (let i = 0; i < lines.length; i += 40) {
      const part = lines.slice(i, i + 40).map((l) => ({
        ...l, unitCost: byId.get(l.itemId)!.cost ?? 10,
        ...(has("expiry") && r.chance(0.7) ? { expiresOn: addDays(localDate(clock.now()), r.int(5, 120)), lotCode: `L${r.int(1000, 9999)}` } : {}),
      }));
      if (suppliers.length) await act("delivery", () => receivePurchase(ctx, manager, { supplierId: r.pick(suppliers), lines: part, reference: `F${r.int(1, 99999)}` }));
    }
  };
  if (tracked.size) await deliver([...tracked].map((itemId) => ({ itemId, qty: weighed.has(itemId) ? 40_000 : needsSerial(itemId) ? 20 : r.int(40, 200) })));

  // ---- One order -----------------------------------------------------------------
  let drawer = 0;
  let serialNo = 0;
  const backOnShelf: string[] = [];
  const nextSerial = () => (backOnShelf.length && r.chance(0.5) ? backOnShelf.shift()! : `35${String(++serialNo).padStart(13, "0")}`);
  const maxLines = business === "grocery" ? 12 : business === "phone" || business === "repair" ? 2 : 5;
  const makeLine = (item: Item): SoldLine => {
    const staffId = item.kind === "service" ? r.pick(workers) : r.chance(0.2) ? r.pick(workers) : null;
    if (weighed.has(item.id)) {
      const grams = r.int(20, 600) * 5;
      return { item, qty: 1, grams, price: weighPrice(item.price, grams), discount: 0, staffId };
    }
    const qty = needsSerial(item.id) ? 1 : r.chance(0.7) ? 1 : r.int(2, 6);
    const options: string[] = [];
    let extra = 0;
    for (const g of (itemGroups.get(item.id) ?? []).map((id) => groups.get(id)).filter((g): g is OptionGroup => !!g)) {
      const pool = [...g.choices];
      const n = Math.min(pool.length, r.int(g.min_select, g.max_select || 2));
      for (let i = 0; i < n; i++) { const c = pool.splice(r.int(0, pool.length - 1), 1)[0]!; options.push(c.id); extra += c.price; }
    }
    return { item, qty, price: item.price + extra, discount: 0, options: options.length ? options : undefined, serials: needsSerial(item.id) ? Array.from({ length: qty }, nextSerial) : undefined, staffId };
  };
  const makeCart = (): SoldLine[] => {
    const n = r.chance(0.5) ? 1 : r.int(1, maxLines);
    return Array.from({ length: n }, () => makeLine(r.pick(r.chance(0.8) ? popular : sellable)));
  };

  const saleMs: number[] = [];
  interface Sold { id: string; customerId: string | null; total: number; cash: number; credit: number; serials: string[] }
  let shiftSales: Sold[] = [];
  const refundable: Sold[] = [];

  /** The checkout: discounts shown while the cart fills, then the payment. */
  const checkout = async (cart: SoldLine[], o: { customerId?: string | null; deposit?: number; discount?: number; plain?: boolean } = {}): Promise<Sold | undefined> => {
    const actor = r.chance(0.85) ? cashier : owner;
    const boss = actor === owner;
    if (boss && !o.plain) {
      for (const l of cart) {
        if (r.chance(0.08)) l.discount = r.int(1, Math.max(1, Math.floor((l.price * l.qty) / 4)));
        else if (r.chance(0.04)) l.override = Math.max(1, Math.round(l.price * 0.9));
        if (l.discount > l.qty * (l.override ?? l.price)) l.discount = 0;
      }
    }
    const lines = cart.map((l) => ({ itemId: l.item.id, qty: l.qty, unitPrice: l.override ?? l.price, discount: l.discount, weighed: l.grams !== undefined, manual: l.discount > 0 || l.override !== undefined, categoryId: l.item.category_id }));
    const gross = lines.reduce((s, l) => s + l.qty * l.unitPrice - l.discount, 0);
    const discount = o.discount ?? (boss && !o.plain && r.chance(0.15) ? Math.floor(gross * 0.1) : 0);
    const customerId = o.customerId !== undefined ? o.customerId : r.chance(0.35) ? r.pick(customers) : null;
    const input: SaleInput = {
      customerId, discount,
      lines: cart.map((l) => ({ itemId: l.item.id, qty: l.qty, ...(l.override !== undefined ? { unitPrice: l.override } : {}), discount: l.discount, staffId: l.staffId ?? null, grams: l.grams, options: l.options, serials: l.serials })),
      payments: [],
    };
    if (coupons.length && r.chance(0.02)) input.coupons = [r.pick(coupons)];
    const preview = async () => (has("promotions") || has("loyalty") ? await previewAdjustments(ctx, input, lines, discount) : []);
    let adj: Awaited<ReturnType<typeof preview>>;
    try { adj = await preview(); } catch (e) {
      if (!(e instanceof PosError && NORMAL.has(e.code))) { await act("preview", () => { throw e; }); return undefined; }
      count("coupon refused");
      input.coupons = [];
      adj = await preview();
    }
    if (customerId && has("loyalty") && r.chance(0.3)) {
      const left = gross - discount - adj.reduce((s, a) => s + a.amount, 0);
      const can = redeemable(cfg, await pointsBalance(db, customerId), left);
      if (can.points > 0) { input.redeemPoints = can.points; adj = await preview(); count("points spent"); }
    }
    const step = await scalar<number>(db, "SELECT rounding_step FROM shop");
    const { total } = computeTotals(lines, discount + adj.reduce((s, a) => s + a.amount, 0), step);
    let left = total;
    const payments: PaymentInput[] = [];
    if (o.deposit && left > 0) { const part = Math.min(o.deposit, left); payments.push({ method: "credit", amount: part }); left -= part; }
    if (left > 0) {
      const roll = r.next();
      if (customerId && !o.deposit && roll < 0.25) payments.push({ method: "credit", amount: left });
      else if (roll < 0.33) payments.push({ method: "transfer", amount: left, reference: `CCP${r.int(1, 9999)}` });
      else if (roll < 0.36 && left > 1) { const a = Math.floor(left / 2); payments.push({ method: "cash", amount: a, tendered: a }, { method: "transfer", amount: left - a }); }
      else payments.push({ method: "cash", amount: left, tendered: Math.ceil(left / 500) * 500 });
    }
    input.payments = payments;
    const t0 = performance.now();
    let sale = await act("sale", () => createSale(ctx, actor, input));
    if (!sale && !o.deposit && payments.some((p) => p.method === "credit")) {
      // Over the limit: the customer pays cash instead.
      input.payments = [{ method: "cash", amount: total }];
      sale = await act("sale", () => createSale(ctx, actor, input));
    }
    saleMs.push(performance.now() - t0);
    if (!sale) return undefined;
    const sum = (m: string) => input.payments.filter((p) => p.method === m).reduce((s, p) => s + p.amount, 0);
    const sold: Sold = { id: sale.id, customerId, total, cash: sum("cash"), credit: sum("credit"), serials: cart.flatMap((l) => l.serials ?? []) };
    drawer += sold.cash;
    if (customerId) owe(customerId, sold.credit);
    shiftSales.push(sold);
    // What the checkout reloads after every sale.
    if (has("inventory") && saleMs.length % 50 === 0) await stockMap(db);
    return sold;
  };

  const kitchenOpen: string[] = [];
  const toKitchen = async (cart: SoldLine[], label: string) => {
    const dishes = cart.filter((l) => l.item.category_id && kitchenCats.has(l.item.category_id));
    if (!dishes.length) return;
    const k = await act("kitchen order", () => sendToKitchen(ctx, cashier, { label, lines: dishes.map((l) => ({ itemId: l.item.id, name_fr: l.item.name_fr, name_ar: l.item.name_ar, qty: l.qty })) }));
    if (k) kitchenOpen.push(k.id);
    while (kitchenOpen.length > 6) {
      const id = kitchenOpen.shift()!;
      for (const s of ["preparing", "ready", "served"] as const) await act("kitchen step", () => setKitchenStatus(ctx, cashier, id, s));
    }
  };

  const repairsOpen: string[] = [];
  const quotesOpen: string[] = [];
  let preorderDue: { id: string; day: string }[] = [];

  /** One customer, whatever they came for. Returns once an order has been rung up. */
  const order = async (): Promise<void> => {
    const roll = r.next();
    if (has("queue") && roll < 0.45) {
      const services = sellable.filter((i) => i.kind === "service");
      const picked = [r.pick(services), ...(r.chance(0.3) ? [r.pick(services)] : [])];
      const customerId = r.chance(0.4) ? r.pick(customers) : null;
      const t = await act("queue ticket", () => addToQueue(ctx, cashier, { customerId, customerName: "Walk-in", staffId: r.chance(0.3) ? r.pick(workers) : null, itemIds: picked.map((i) => i.id) }));
      if (t) {
        if (r.chance(0.05)) { await act("queue left", () => finishTicket(ctx, cashier, t.id, "left")); }
        else {
          const worker = t.staff_id ?? r.pick(workers);
          if (await act("queue serve", () => startServing(ctx, cashier, t.id, worker))) {
            clock.advance(60_000);
            await act("queue done", () => finishTicket(ctx, cashier, t.id, "done"));
          } else await act("queue left", () => finishTicket(ctx, cashier, t.id, "left"));
          await checkout(picked.map((i) => ({ ...makeLine(i), qty: 1, staffId: worker })), { customerId });
          return;
        }
      }
    }
    if (has("tables") && roll < 0.6) {
      const free = (await listTables(ctx)).filter((t) => t.status === "free");
      const table = free.length ? r.pick(free) : null;
      if (table && await act("seat table", () => seatTable(ctx, cashier, table.id))) {
        const cart = makeCart();
        if (has("kitchen")) await toKitchen(cart, table.name);
        await checkout(cart);
        await act("free table", () => freeTable(ctx, cashier, table.id));
        return;
      }
    }
    if (has("repairs") && roll < 0.3) {
      const deposit = r.chance(0.5) ? r.int(1, 10) * 100 : 0;
      const method = r.chance(0.85) ? "cash" as const : "transfer" as const;
      const customerId = r.pick(customers);
      const made = await act("repair in", () => createRepair(ctx, cashier, { customerId, device: "Samsung A15", serial: `SN${r.int(1, 1e9)}`, problem: "Ne s'allume plus", estimate: 4000, deposit, depositMethod: method, technicianId: r.pick(workers), promisedOn: addDays(localDate(clock.now()), 2) }));
      if (made) { if (method === "cash") drawer += deposit; owe(customerId, -deposit); repairsOpen.push(made.id); }
      if (repairsOpen.length > 25) {
        const id = repairsOpen.shift()!;
        await act("repair step", () => setRepairStatus(ctx, manager, id, "in_progress"));
        const parts = Array.from({ length: r.int(1, 3) }, () => r.pick(sellable.filter((i) => !needsSerial(i.id))));
        const work = parts.map((i) => ({ itemId: i.id, qty: 1, price: i.price }));
        await act("repair lines", () => setRepairLines(ctx, manager, id, work));
        const t = (await getRepair(ctx, id))!;
        if (r.chance(0.08)) {
          const before = t.deposit;
          const back = r.chance(0.7);
          if (await act("repair cancelled", async () => { await cancelRepair(ctx, manager, id, { reason: "Trop cher", returnDeposit: back }); return true; }) && back) { drawer -= before; owe(t.customer_id, before); }
        } else {
          await act("repair step", () => setRepairStatus(ctx, manager, id, "ready"));
          const s = await checkout(parts.map((i) => ({ item: i, qty: 1, price: i.price, discount: 0, staffId: i.kind === "service" ? t.technician_id : null })), { customerId: t.customer_id, deposit: t.deposit || undefined, plain: true });
          if (s) await act("repair delivered", () => markRepairDelivered(ctx, cashier, id, s.id));
          return;
        }
      }
    }
    if (has("quotes") && roll < 0.12) {
      const cart = makeCart();
      const customerId = r.chance(0.6) ? r.pick(customers) : null;
      const q = await act("quote", () => saveQuote(ctx, cashier, { kind: r.chance(0.5) ? "quote" : "proforma", customerId, clientName: "SARL Bâtir", validUntil: addDays(localDate(clock.now()), 15), lines: cart.map((l) => ({ itemId: l.item.id, name_fr: l.item.name_fr, name_ar: l.item.name_ar, qty: l.qty, unitPrice: l.price })) }));
      if (q) quotesOpen.push(q.id);
      if (quotesOpen.length > 30) {
        const id = quotesOpen.shift()!;
        if (r.chance(0.35)) await act("quote cancelled", () => cancelQuote(ctx, cashier, id, "Pas de réponse"));
        else {
          const d = (await getQuote(ctx, id))!;
          const s = await checkout(d.lines.map((l) => ({ item: byId.get(l.item_id!)!, qty: l.qty, price: l.unit_price, discount: 0, staffId: null })), { customerId: d.customer_id, plain: true });
          if (s) await act("quote sold", () => markQuoteConverted(ctx, cashier, id, s.id));
          return;
        }
      }
    }
    if (has("preorders") && roll < 0.08) {
      const day = addDays(localDate(clock.now()), r.int(1, 6));
      const picked = [...new Set([r.pick(sellable), r.pick(sellable)])].map((i) => ({ itemId: i.id, qty: r.int(1, 20), unitPrice: i.price }));
      const total = picked.reduce((s, l) => s + l.qty * l.unitPrice, 0);
      const deposit = r.chance(0.6) ? Math.floor(total / 2) : 0;
      const customerId = r.pick(customers);
      const p = await act("pre-order", () => createPreorder(ctx, cashier, { customerId, pickupOn: day, pickupTime: "16:00", note: "Joyeux anniversaire", lines: picked, deposit }));
      if (p) { drawer += deposit; owe(customerId, -deposit); preorderDue.push({ id: p.id, day }); }
    }
    const due = has("preorders") ? preorderDue.find((p) => p.day <= localDate(clock.now())) : undefined;
    if (due) {
      preorderDue = preorderDue.filter((p) => p !== due);
      const p = (await getPreorder(ctx, due.id))!;
      if (r.chance(0.06)) {
        const back = r.chance(0.5);
        if (await act("pre-order cancelled", async () => { await cancelPreorder(ctx, manager, p.id, { reason: "Annulée", returnDeposit: back }); return true; }) && back) { drawer -= p.deposit; owe(p.customer_id, p.deposit); }
      } else {
        await act("pre-order ready", () => setPreorderReady(ctx, cashier, p.id, true));
        const s = await checkout(p.lines.map((l) => ({ item: byId.get(l.item_id)!, qty: l.qty, price: l.unit_price, discount: 0, staffId: null })), { customerId: p.customer_id, deposit: p.deposit || undefined, plain: true });
        if (s) await act("pre-order picked up", () => markPreorderPickedUp(ctx, cashier, p.id, s.id));
        return;
      }
    }
    const cart = makeCart();
    if (has("kitchen")) await toKitchen(cart, "");
    await checkout(cart);
  };

  const undo = async () => {
    if (shiftSales.length && r.chance(0.01)) {
      const s = shiftSales.splice(r.int(0, shiftSales.length - 1), 1)[0]!;
      if (await act("void", async () => { await voidSale(ctx, owner, s.id, "Erreur"); return true; })) {
        drawer -= s.cash;
        if (s.customerId) owe(s.customerId, -s.credit);
        backOnShelf.push(...s.serials);
      }
    }
    if (refundable.length && r.chance(0.03)) {
      const s = r.pick(refundable);
      const d = (await getSale(ctx, s.id))!;
      if (d.status !== "completed") return;
      const open = d.lines.filter((l) => l.qty - l.refunded_qty > 0);
      const lines = r.chance(0.4) ? undefined : [r.pick(open)].map((l) => ({ saleLineId: l.id, qty: r.int(1, l.qty - l.refunded_qty) }));
      const method = s.customerId && s.credit > 0 ? "credit" as const : r.chance(0.9) ? "cash" as const : "transfer" as const;
      const back = await act("refund", () => refundSale(ctx, owner, { saleId: s.id, lines, method, reason: "Article défectueux" }));
      if (back) {
        if (method === "cash") drawer += back.total;
        if (method === "credit") owe(s.customerId!, back.total);
        const all = (await getSale(ctx, s.id))!;
        if (all.status === "refunded") {
          const net = all.total + all.refunds.reduce((n, x) => n + x.total, 0);
          if (net !== 0) mismatch(`refunded sale ${all.number} keeps ${net}`);
          backOnShelf.push(...s.serials);
        } else if (all.refunds.reduce((n, x) => n - x.total, 0) > all.total) mismatch(`sale ${all.number}: refunded more than was paid`);
      }
    }
  };

  // ---- Days ------------------------------------------------------------------------
  let done = 0;
  let days = 0;
  const firstDay = localDate(clock.now());
  while (done < opts.orders) {
    const date = new Date(clock.t);
    clock.t = new Date(date.getFullYear(), date.getMonth(), date.getDate() + (days ? 1 : 0), 8, 0, 0);
    days++;
    const today = localDate(clock.now());
    drawer = 5000;
    shiftSales = [];
    if (!(await act("open shift", () => openShift(ctx, cashier, 5000)))) break;

    if (has("expiry") && days % 3 === 0) {
      for (const lot of (await listLots(ctx, { days: -1 })).slice(0, 60)) await act("write-off", () => writeOffLot(ctx, manager, { lotId: lot.id, reason: "Périmé" }));
    }
    if (tracked.size && days % 7 === 0) {
      const wanted = (await reorderSuggestions(ctx, { cover: 9 })).map((s) => ({ itemId: s.item_id, qty: s.suggested }));
      await deliver(wanted);
      for (const id of suppliers) {
        const owed = await supplierBalance(db, id);
        if (owed > 0) await act("supplier paid", () => paySupplier(ctx, owner, { supplierId: id, amount: Math.ceil(owed * 0.6), method: "transfer" }));
      }
      const item = r.pick([...tracked]);
      await act("stock count", () => countStock(ctx, manager, { itemId: item, counted: r.int(0, 60) }));
      await act("stock loss", () => adjustStock(ctx, manager, { itemId: r.pick([...tracked]), delta: -1, reason: "Cassé" }));
    }
    const booked: string[] = [];
    if (has("appointments")) {
      for (let i = 0; i < 6; i++) {
        const id = await act("appointment", () => bookAppointment(ctx, cashier, { customerName: `RDV ${i}`, staffId: r.pick(workers), startAt: `${today}T${String(r.int(9, 18)).padStart(2, "0")}:${r.pick(["00", "30"])}`, durationMin: 30, itemIds: [sellable[0]!.id] }));
        if (id) booked.push(id);
      }
    }

    const n = Math.min(perDay, opts.orders - done);
    const gap = Math.floor((12.5 * 3600_000) / n);
    const refundableFrom = done;
    for (let i = 0; i < n; i++) {
      clock.advance(Math.max(1000, gap - (has("queue") ? 60_000 : 0)));
      const before = counts.sale ?? 0;
      await order();
      if ((counts.sale ?? 0) === before) await checkout(makeCart());
      done++;
      await undo();
      if (booked.length && i % Math.ceil(n / 7) === 0) {
        const id = booked.shift()!;
        if (r.chance(0.2)) await act("appointment missed", () => setAppointmentStatus(ctx, cashier, id, "no_show"));
        else {
          const t = await act("appointment arrived", () => arriveAppointment(ctx, cashier, id, { toQueue: true }));
          if (t) await act("queue left", () => finishTicket(ctx, cashier, t.id, "done"));
        }
      }
    }
    void refundableFrom;

    // Kridi paid back, small expenses, supplier paid from the drawer.
    for (let i = 0; i < 6; i++) {
      const c = r.pick(customers);
      const owed = kridi.get(c)!;
      if (owed <= 0) continue;
      const amount = r.chance(0.5) ? owed : Math.ceil(owed / 2);
      const method = r.chance(0.8) ? "cash" as const : "transfer" as const;
      if (await act("repayment", () => recordRepayment(ctx, cashier, { customerId: c, amount, method }))) { owe(c, -amount); if (method === "cash") drawer += amount; }
    }
    if (await act("cash out", () => addCashMovement(ctx, manager, { kind: "out", amount: 300, reason: "Café" }))) drawer -= 300;

    const shift = (await getOpenShift(ctx))!;
    const expected = (await cashBreakdown(db, shift.id)).expected;
    if (expected !== drawer) mismatch(`${today}: drawer should be ${drawer}, app expects ${expected}`);
    let rest = Math.max(0, expected);
    const cash = [...DENOMINATIONS].sort((a, b) => b.value - a.value).map((d) => { const c = Math.floor(rest / d.value); rest -= c * d.value; return { ...d, count: c }; });
    clock.t = new Date(clock.t.getFullYear(), clock.t.getMonth(), clock.t.getDate(), 21, 30, 0);
    await act("close shift", () => closeShift(ctx, cashier, { counts: cash }));
    const z = await act("Z report", () => zReport(ctx, shift.id));
    if (z && z.payments.reduce((s, p) => s + p.amount, 0) !== z.summary.net) mismatch(`${today}: Z report payments do not add up to the net`);
    for (const s of shiftSales) if (r.chance(0.2)) refundable.push(s);
    if (refundable.length > 400) refundable.splice(0, refundable.length - 400);
  }

  // ---- Checks -----------------------------------------------------------------------
  const lastDay = localDate(clock.now());
  await checkBooks(db, kridi, mismatch);
  const report = await periodReport(ctx, firstDay, lastDay);
  const paid = report.payments.reduce((s, p) => s + p.amount, 0);
  if (paid !== report.summary.net) mismatch(`report: payments ${paid}, net ${report.summary.net}`);
  const perDayTotal = report.byDay.reduce((s, d) => s + d.amount, 0);
  if (perDayTotal !== report.summary.net) mismatch(`report: days ${perDayTotal}, net ${report.summary.net}`);
  const year = Number(lastDay.slice(0, 4));
  if (firstDay.slice(0, 4) === lastDay.slice(0, 4)) {
    const tax = await taxOverview(ctx, year);
    if (tax.actual.total !== report.summary.net) mismatch(`taxes: turnover ${tax.actual.total}, net ${report.summary.net}`);
  }

  // ---- What every screen loads ----------------------------------------------------------
  const screens: Timing[] = [];
  const time = async (name: string, fn: () => Promise<unknown>) => {
    const t0 = performance.now();
    const out = await act(`screen: ${name}`, fn);
    screens.push({ name, ms: Math.round((performance.now() - t0) * 10) / 10, rows: Array.isArray(out) ? out.length : out instanceof Map ? out.size : 1 });
  };
  const topCustomer = [...kridi.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  const monthAgo = addDays(lastDay, -30);
  const someSale = (await listSales(ctx, { limit: 1 }))[0]!.id;
  await time("checkout: products", () => listItems(ctx));
  if (has("inventory")) await time("checkout: stock on tiles", () => stockMap(db));
  if (has("expiry")) await time("checkout: expiry on tiles", () => nextExpiryMap(db));
  await time("sales: today", () => listSales(ctx, { from: lastDay, to: lastDay }));
  await time("sales: whole period", () => listSales(ctx, { from: firstDay, to: lastDay }));
  await time("sales: search a number", () => listSales(ctx, { from: firstDay, to: lastDay, search: "0042" }));
  await time("sales: one ticket", () => getSale(ctx, someSale));
  await time("sales: export everything", () => listSales(ctx, { from: firstDay, to: lastDay, limit: 1_000_000 }));
  await time("shift: history", () => listShifts(ctx, 30));
  const lastShift = (await listShifts(ctx, 1))[0]!.id;
  await time("shift: Z report", () => zReport(ctx, lastShift));
  await time("reports: today", () => periodReport(ctx, lastDay, lastDay));
  await time("reports: month", () => periodReport(ctx, monthAgo, lastDay));
  await time("reports: whole period", () => periodReport(ctx, firstDay, lastDay));
  await time("reports: profit summary", () => profitSummary(db, firstDay, lastDay));
  await time("reports: profit by day", () => profitByDay(db, firstDay, lastDay));
  await time("reports: profit by product", () => profitByItem(db, firstDay, lastDay));
  await time("reports: kridi outstanding", () => creditOutstanding(db));
  await time("customers: list", () => listCustomers(ctx));
  await time("customers: with debt", () => listCustomers(ctx, { withDebtOnly: true }));
  await time("customers: one account", () => ledger(ctx, topCustomer));
  await time("customers: one card", () => getCustomer(ctx, topCustomer));
  await time("audit log", () => listAudit(db));
  if (has("taxes")) await time("taxes", () => taxOverview(ctx, year));
  if (has("loyalty")) { await time("customers: points", () => pointsMap(db)); await time("customers: points history", () => pointsHistory(db, topCustomer)); }
  if (has("promotions")) {
    await time("marketing: offers used", () => promotionStats(db, firstDay, lastDay));
    await time("marketing: loyal customers", () => campaignTargets(ctx, "loyal", "test"));
  }
  if (has("inventory")) {
    await time("inventory: list", () => listStock(ctx));
    await time("inventory: low stock", () => lowStock(ctx));
    await time("inventory: value", () => stockValue(ctx));
    await time("inventory: one product's history", () => itemMovements(ctx, popular.find((i) => tracked.has(i.id))?.id ?? popular[0]!.id));
    await time("inventory: reorder", () => reorderSuggestions(ctx));
    await time("inventory: production plan", () => productionPlan(ctx, addDays(lastDay, 1)));
  }
  if (has("expiry")) { await time("inventory: lots", () => listLots(ctx, { days: 30 })); await time("inventory: expiry badge", () => expirySummary(ctx, 7)); }
  if (has("suppliers")) {
    await time("suppliers: list", () => listSuppliers(ctx));
    await time("suppliers: debts", () => supplierDebts(ctx, lastDay));
    await time("suppliers: one account", () => supplierLedger(ctx, suppliers[0]!));
  }
  if (has("services")) await time("reports: commissions", () => staffEarnings(db, scopeDates(firstDay, lastDay)));
  if (has("queue")) await time("queue", async () => { const q = await listQueue(ctx); estimateWaits(q, workers, await serviceDurations(db), clock.now()); return q; });
  if (has("appointments")) await time("appointments", () => listAppointments(ctx, lastDay));
  if (has("tables")) await time("tables", () => listTables(ctx));
  if (has("kitchen")) { await time("kitchen", () => activeKitchenOrders(ctx)); await time("kitchen: done", () => doneKitchenOrders(ctx)); }
  if (has("repairs")) { await time("repairs: board", () => listRepairs(ctx, { open: true })); await time("repairs: search", () => listRepairs(ctx, { search: "Client 12" })); }
  if (has("quotes")) { await time("quotes: open", () => listQuotes(ctx, { open: true })); await time("quotes: search", () => listQuotes(ctx, { search: "batir" })); }
  if (has("preorders")) { await time("pre-orders", () => listPreorders(ctx)); await time("pre-orders: to make", () => productionList(ctx, addDays(lastDay, 1))); }

  const avg = (xs: number[]) => Math.round((xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length)) * 100) / 100;
  return {
    edition: opts.edition, business, orders: done, days, counts,
    problems: [...problems.values()].sort((a, b) => b.count - a.count), mismatches,
    sale: { first: avg(saleMs.slice(0, 500)), last: avg(saleMs.slice(-500)), max: Math.round(saleMs.reduce((m, x) => Math.max(m, x), 0)) },
    screens, seconds: Math.round((performance.now() - started) / 1000),
  };
}

/** The database against itself, and the kridi book against the simulator's. */
async function checkBooks(db: Db, kridi: Map<string, number>, mismatch: (s: string) => void): Promise<void> {
  const ok = await one<{ integrity_check: string }>(db, "PRAGMA integrity_check");
  if (ok?.integrity_check !== "ok") mismatch(`integrity_check: ${ok?.integrity_check}`);
  const fk = await db.select("PRAGMA foreign_key_check");
  if (fk.length) mismatch(`${fk.length} broken links between tables`);
  const none = async (what: string, sql: string) => {
    const n = await scalar<number>(db, `SELECT COUNT(*) FROM (${sql})`);
    if (n) mismatch(`${what}: ${n} rows`);
  };
  await none("payments differ from the sale's total", "SELECT s.id FROM sale s LEFT JOIN payment p ON p.sale_id = s.id GROUP BY s.id HAVING COALESCE(SUM(p.amount), 0) <> s.total");
  await none("lines differ from the sale's subtotal", "SELECT s.id FROM sale s JOIN sale_line l ON l.sale_id = s.id GROUP BY s.id HAVING SUM(l.line_total) <> s.subtotal");
  await none("total is not subtotal - discount + rounding", "SELECT id FROM sale WHERE total <> subtotal - discount + rounding");
  await none("two sales with one number", "SELECT number FROM sale GROUP BY number HAVING COUNT(*) > 1");
  await none("refunded more than sold", "SELECT l.id FROM sale_line l JOIN sale_line r ON r.refund_of_line_id = l.id GROUP BY l.id HAVING -SUM(r.qty) > l.qty");
  await none("stock taken differs from the line", `SELECT m.id FROM stock_movement m JOIN sale_line l ON l.id = m.sale_line_id LEFT JOIN sale_line_weight w ON w.line_id = l.id
    WHERE m.kind IN ('sale','refund') AND m.qty_delta <> -COALESCE(w.grams, l.qty)`);
  await none("voided sale still holds stock", "SELECT m.sale_id FROM stock_movement m JOIN sale s ON s.id = m.sale_id WHERE s.status = 'voided' GROUP BY m.sale_id HAVING SUM(m.qty_delta) <> 0");
  await none("lot below zero or over its size", "SELECT l.id FROM stock_lot l JOIN stock_lot_move m ON m.lot_id = l.id GROUP BY l.id HAVING SUM(m.qty) < 0 OR SUM(m.qty) > l.qty");
  await none("voided sale still gives points", "SELECT sale_id FROM loyalty_ledger WHERE sale_id IN (SELECT id FROM sale WHERE status = 'voided') GROUP BY sale_id HAVING SUM(points) <> 0");
  await none("customer with fewer than zero points without a refund", `SELECT customer_id FROM loyalty_ledger GROUP BY customer_id HAVING SUM(points) < 0 AND SUM(kind = 'refund') = 0`);
  await none("refunded sale still pays a commission", `SELECT s.id FROM sale s WHERE s.status = 'refunded' AND 0 <> (SELECT COALESCE(SUM(c.amount), 0) FROM sale_line_commission c JOIN sale_line l ON l.id = c.sale_line_id
    WHERE l.sale_id = s.id OR l.refund_of_line_id IN (SELECT id FROM sale_line WHERE sale_id = s.id))`);
  await none("one serial number sold twice", `SELECT x.serial FROM sale_line_serial x JOIN sale_line l ON l.id = x.line_id JOIN sale s ON s.id = l.sale_id
    WHERE s.kind = 'sale' AND s.status = 'completed' AND NOT EXISTS (SELECT 1 FROM sale_line r WHERE r.refund_of_line_id = l.id) GROUP BY x.serial HAVING COUNT(*) > 1`);
  for (const [id, want] of kridi) {
    const got = await customerBalance(db, id);
    if (got !== want) mismatch(`kridi of a customer should be ${want}, app says ${got}`);
  }
}
