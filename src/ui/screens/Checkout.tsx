import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { findItemByBarcode, itemName, listCategories, listItems, saveCategory, saveItem, type Item } from "../../core/catalog";
import { isUnpriced, starterProduct } from "../../core/starter";
import { PriceFirst, starterData } from "../starter";
import { listCustomers, saveCustomer } from "../../core/customers";
import { photoMap, setItemPhoto } from "../../core/photos";
import { holdCart, listHeldCarts, recallCart } from "../../core/held";
import { quickCashOptions } from "../../core/money";
import { PRESETS } from "../../core/presets";
import { computeTotals, createSale, lineNames, previewAdjustments, weighPrice, type PaymentInput, type PaymentMethod } from "../../core/sales";
import type { SaleAdjustment } from "../../core/modules";
import { LOYALTY_KEY, loyaltyConfig, pointsBalance, redeemable, salePoints } from "../../modules/loyalty";
import { PROMOTIONS_KEY } from "../../modules/promotions";
import { WhatsAppReceipt } from "../whatsapp";
import { publishDisplay } from "../display";
import { serialRules } from "../../core/serials";
import { EXPIRY_KEY, nextExpiryMap } from "../../modules/expiry";
import { markRepairDelivered } from "../../modules/repairs";
import { markQuoteConverted, QUOTES_KEY } from "../../modules/quotes";
import { markPreorderPickedUp } from "../../modules/preorders";
import { SaveQuoteDialog } from "../quotes";
import { KITCHEN_KEY, kitchenItems, sendToKitchen } from "../../modules/kitchen";
import { printKitchenTicket } from "../print";
import { variantIndex } from "../../core/variants";
import { itemOptionsMap, listOptionGroups, type OptionGroup } from "../../core/options";
import { findItemByPlu, formatWeight, getScaleConfig, parseScaleBarcode, parseWeightInput, weighedMap } from "../../core/weight";
import { listStaff, type Staff } from "../../core/staff";
import { INVENTORY_KEY, stockMap, stockStatus } from "../../modules/inventory";
import { BARCODE_KEY, normalizeBarcode } from "../../modules/barcode";
import { SERVICES_KEY } from "../../modules/services";
import { freeTable, listTables, seatTable, TABLES_KEY, type DiningTable } from "../../modules/tables";
import { activeTab, closeTab, cycleTab, MAX_TABS, openTab, switchTab, TABS_KEY, updateActive } from "../../modules/tabs";
import { cartCount, EMPTY, usePersistentTabs, type Cart, type CartLine, type Tabs } from "../carts";
import { useScanner } from "../scanner";
import { attempt, Button, cx, errorText, Field, Input, Modal, MoneyInput, today, useLoad, useMoney, fmtTime, Keys } from "../components/kit";
import { Icon } from "../components/icons";
import { PhotoPicker } from "../components/PhotoPicker";
import { OptionsDialog, optionsLine, type PickedOption } from "../options";
import { VariantPicker } from "../variants";
import { fmtDay, SerialDialog } from "../serials";
import { useHotkeys } from "../shortcuts";
import { play } from "../sound";
import { printSale } from "../print";
import { actor, ctx, useCan, usePos } from "../store";

export function Checkout() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const shop = usePos((s) => s.shop)!;
  const shift = usePos((s) => s.shift);
  const modules = usePos((s) => s.modules);
  const vocab = PRESETS[shop.business_type].vocabulary;
  const servicesOn = modules.has(SERVICES_KEY);
  const inventoryOn = modules.has(INVENTORY_KEY);
  const barcodeOn = modules.has(BARCODE_KEY);
  const tablesOn = modules.has(TABLES_KEY);
  const canCatalog = useCan("catalog.manage");
  const canDiscount = useCan("sale.discount");
  const canOverride = useCan("sale.price_override");
  const canQuote = useCan("quotes.manage");
  const [quoting, setQuoting] = useState(false);
  const kitchenOn = modules.has(KITCHEN_KEY);
  const [kitchenSet] = useLoad(() => (kitchenOn ? kitchenItems(ctx().db) : Promise.resolve(new Set<string>())), [kitchenOn]);

  const [categories] = useLoad(() => listCategories(ctx()), []);
  const [items, reloadItems] = useLoad(() => listItems(ctx()), []);
  const [weighed] = useLoad(() => weighedMap(ctx()), []);
  const [scale] = useLoad(() => getScaleConfig(ctx()), []);
  const [weighing, setWeighing] = useState<Item | null>(null);
  const [pricing, setPricing] = useState<Item | null>(null);
  const [optionMap] = useLoad(() => itemOptionsMap(ctx()), []);
  const [optionGroups] = useLoad(() => listOptionGroups(ctx()), []);
  const [choosing, setChoosing] = useState<{ item: Item; groups: OptionGroup[] } | null>(null);
  const [variants] = useLoad(() => variantIndex(ctx()), []);
  const [pickingVariant, setPickingVariant] = useState<Item | null>(null);
  const [serialRule] = useLoad(() => serialRules(ctx()), []);
  // Items whose first lot is past its date: the cart line warns the cashier.
  const [expiries] = useLoad(() => (modules.has(EXPIRY_KEY) ? nextExpiryMap(ctx().db) : Promise.resolve(new Map<string, string>())), []);
  const [askSerial, setAskSerial] = useState<Item | null>(null);
  const [photos, reloadPhotos] = useLoad(() => photoMap(ctx().db), []);
  const [staff] = useLoad(() => listStaff(ctx()), []);
  const workers = staff ?? [];
  const [cat, setCat] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [tabState, setTabState] = usePersistentTabs();
  const cart = activeTab(tabState);
  const setCart = (c: Cart | ((c: Cart) => Cart)) => setTabState((s) => updateActive(s, typeof c === "function" ? c : () => c));
  // Tables need one cart per table, so they bring tabs with them. Leftover tabs stay visible if the module is turned off.
  const tabsOn = modules.has(TABS_KEY) || tablesOn || tabState.tabs.length > 1;
  const [pickTable, setPickTable] = useState(false);
  const [newProduct, setNewProduct] = useState<string | null>(null);
  const [currentStaff, setCurrentStaff] = useState<string | null>(null);
  const [editing, setEditing] = useState<CartLine | null>(null);
  const [paying, setPaying] = useState(false);
  const [discounting, setDiscounting] = useState(false);
  const [pickCustomer, setPickCustomer] = useState(false);
  const [showHeld, setShowHeld] = useState(false);
  const [lastSale, setLastSale] = useState<{ id: string; number: string; change: number; total: number; customer: Cart["customer"]; points: number } | null>(null);
  const loyaltyOn = modules.has(LOYALTY_KEY);
  const promosOn = modules.has(PROMOTIONS_KEY);
  const [loyalty] = useLoad(() => (loyaltyOn ? loyaltyConfig(ctx().db) : Promise.resolve(null)), [loyaltyOn]);
  const [couponOpen, setCouponOpen] = useState(false);
  const [stock] = useLoad(() => (inventoryOn ? stockMap(ctx().db) : Promise.resolve(new Map<string, { qty: number; min_qty: number }>())), [inventoryOn, lastSale?.id]);
  const [flashKey, setFlashKey] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const cartEnd = useRef<HTMLLIElement>(null);

  /** Switches tab. A tab left empty (just paid, or never used) closes, so the strip stays short. */
  const goTab = (i: number) => {
    setLastSale(null);
    setTabState((s) => {
      if (i === s.active) return s;
      const left = s.tabs[s.active]!;
      const next = switchTab(s, i);
      return !left.lines.length && !left.table && s.tabs.length > 1 ? closeTab(next, s.active, EMPTY) : next;
    });
    setTimeout(() => searchRef.current?.focus(), 0);
  };
  const newTab = (seed: Cart = EMPTY) => {
    setLastSale(null);
    play("tap");
    const cur = activeTab(tabState);
    // An empty, unlinked cart is already a fresh tab: reuse it.
    if (!cur.lines.length && !cur.table && !cur.customer) setTabState((s) => updateActive(s, () => seed));
    else if (tabState.tabs.length >= MAX_TABS) usePos.getState().toast("error", t("checkout.tabsFull", { n: MAX_TABS }));
    else setTabState((s) => openTab(s, seed));
    setTimeout(() => searchRef.current?.focus(), 0);
  };
  const closeTabAt = async (i: number) => {
    const c = tabState.tabs[i];
    if (!c || c.lines.length) return;
    play("remove");
    if (c.table) await attempt(() => freeTable(ctx(), actor(), c.table!.id));
    setTabState((s) => closeTab(s, i, EMPTY));
  };
  /** Opens the tab of a table, or a new tab for it (from the tables screen or the picker). */
  const openTableTab = (table: { id: string; name: string }) => {
    const i = tabState.tabs.findIndex((c) => c.table?.id === table.id);
    if (i >= 0) return goTab(i);
    newTab({ ...EMPTY, table });
  };
  const pending = usePos((s) => s.pendingTable);
  const pendingCart = usePos((s) => s.pendingCart);
  useEffect(() => {
    // Read and clear in one step, so a second run of this effect (React dev mode) opens nothing twice.
    const { pendingTable: p, pendingCart: pc } = usePos.getState();
    if (p) {
      usePos.setState({ pendingTable: null });
      openTableTab(p);
    }
    if (pc) {
      usePos.setState({ pendingCart: null });
      if (tabsOn) newTab(pc);
      else {
        if (cart.lines.length) void holdCart(ctx(), cart.customer?.name ?? fmtTime(new Date().toISOString()), cart, actor().id);
        setLastSale(null);
        setCart(pc);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, pendingCart]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    // Sizes and colours sit behind their model's tile; a search finds them directly ("jean 42").
    // Starter products still without a price stay off the tiles until priced: they are found by scan or search.
    return (items ?? []).filter((i) =>
      q ? i.name_ar.includes(q) || i.name_fr.toLowerCase().includes(q) || i.barcode === q : !variants?.children.has(i.id) && !isUnpriced(i) && (!cat || i.category_id === cat),
    );
  }, [items, cat, search, variants]);

  // Promotions, coupon and points, worked out the same way the sale will (refreshed every minute for happy hours).
  const [adj, setAdj] = useState<SaleAdjustment[]>([]);
  const [minute, setMinute] = useState(0);
  useEffect(() => { const id = setInterval(() => setMinute((m) => m + 1), 60_000); return () => clearInterval(id); }, []);
  const adjKey = JSON.stringify([cart.lines.map((l) => [l.itemId, l.qty, l.unitPrice, l.discount, l.listPrice]), cart.discount, cart.customer?.id, cart.redeemPoints, cart.coupons, minute]);
  useEffect(() => {
    if (!promosOn && !loyaltyOn) return setAdj([]);
    let alive = true;
    previewAdjustments(ctx(), { lines: [], payments: [], customerId: cart.customer?.id ?? null, redeemPoints: cart.redeemPoints, coupons: cart.coupons }, cart.lines.map((l) => ({
      itemId: l.itemId, qty: l.qty, unitPrice: l.unitPrice, discount: l.discount, weighed: l.grams !== undefined, manual: l.discount > 0 || l.unitPrice !== l.listPrice,
    })), cart.discount).then((a) => alive && setAdj(a)).catch((e) => {
      if (!alive) return;
      usePos.getState().toast("error", errorText(e));
      // A coupon or points that no longer apply come off the cart.
      setCart((c) => ({ ...c, coupons: undefined, redeemPoints: undefined }));
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adjKey, promosOn, loyaltyOn]);
  const autoDiscount = adj.reduce((n, a) => n + a.amount, 0);
  const totals = computeTotals(cart.lines, cart.discount + autoDiscount, shop.rounding_step);
  const [points, setPoints] = useState<number | null>(null);
  useEffect(() => {
    setPoints(null);
    if (loyaltyOn && cart.customer) void pointsBalance(ctx().db, cart.customer.id).then(setPoints);
  }, [loyaltyOn, cart.customer?.id, lastSale?.id]);
  const canRedeem = loyalty && points !== null && !cart.redeemPoints ? redeemable(loyalty, points, totals.subtotal - cart.discount - autoDiscount) : null;
  useEffect(() => { publishDisplay({ cart, totals, adjustments: adj, lang, points, lastSale: lastSale && !cart.lines.length ? { total: lastSale.total, change: lastSale.change, points: lastSale.points } : null }); }, [cart, totals.total, adj, lang, points, lastSale]);
  const missingStaff = servicesOn && cart.lines.some((l) => l.kind === "service" && !l.staffId);
  /** The line +, − and Delete act on: the one picked with Alt+arrows, else the last one added. */
  const [picked, setPicked] = useState<string | null>(null);
  const lastLine = cart.lines.find((l) => l.key === picked) ?? cart.lines[cart.lines.length - 1];
  const pickLine = (d: number) => {
    const i = lastLine ? cart.lines.indexOf(lastLine) + d : -1;
    const l = cart.lines[i];
    if (!l) return;
    setPicked(l.key);
    document.querySelector(`[data-line="${l.key}"]`)?.scrollIntoView({ block: "nearest" });
  };

  const add = (item: Item, weight?: { grams: number } | { price: number }, options?: PickedOption[], serial?: string) => {
    if (weighed?.has(item.id) && !weight) { play("tap"); return setWeighing(item); }
    if (isUnpriced(item) && !weight) { play("tap"); return setPricing(item); }
    if (variants?.models.get(item.id)) { play("tap"); return setPickingVariant(item); }
    if (serialRule?.has(item.id)) {
      if (!serial) { play("tap"); return setAskSerial(item); }
      // One line per unit sold by serial: never merged, quantity stays 1.
      if (cart.lines.some((l) => l.serial === serial)) return usePos.getState().toast("error", t("errors.serial_twice"));
      setPicked(null);
      setLastSale(null);
      play("add");
      const key = crypto.randomUUID();
      setCart((c) => ({ ...c, lines: [...c.lines, { key, itemId: item.id, name_ar: item.name_ar, name_fr: item.name_fr, kind: item.kind, listPrice: item.price, unitPrice: item.price, qty: 1, discount: 0, staffId: servicesOn ? currentStaff : null, serial }] }));
      setTimeout(() => { setFlashKey(key); cartEnd.current?.scrollIntoView({ block: "nearest" }); }, 0);
      return;
    }
    const groupIds = optionMap?.get(item.id);
    if (groupIds?.length && !options) {
      const groups = groupIds.map((id) => optionGroups?.find((g) => g.id === id)).filter((g): g is OptionGroup => !!g && g.choices.length > 0);
      if (groups.length) { play("tap"); return setChoosing({ item, groups }); }
    }
    setPicked(null);
    setLastSale(null);
    play("add");
    let key = "";
    if (weight) {
      // Weighed goods: one line per weighing, never merged.
      key = crypto.randomUUID();
      const line: CartLine = "price" in weight
        ? { key, itemId: item.id, name_ar: item.name_ar, name_fr: item.name_fr, kind: item.kind, listPrice: weight.price, unitPrice: weight.price, qty: 1, discount: 0, staffId: null,
            perKg: item.price, scalePrice: weight.price, grams: item.price > 0 ? Math.round((weight.price * 1000) / item.price) : 0 }
        : { key, itemId: item.id, name_ar: item.name_ar, name_fr: item.name_fr, kind: item.kind, listPrice: weighPrice(item.price, weight.grams), unitPrice: weighPrice(item.price, weight.grams), qty: 1, discount: 0, staffId: null,
            perKg: item.price, grams: weight.grams };
      setCart((c) => ({ ...c, lines: [...c.lines, line] }));
      setTimeout(() => { setFlashKey(key); cartEnd.current?.scrollIntoView({ block: "nearest" }); }, 0);
      return;
    }
    const price = item.price + (options ?? []).reduce((s, o) => s + o.price, 0);
    const optKey = (o?: PickedOption[]) => (o ?? []).map((x) => x.id).join(",");
    setCart((c) => {
      const staffId = servicesOn ? currentStaff : null;
      // Same item with the same options merges into one line (two "Grand + Fromage" burgers = qty 2).
      const same = c.lines.find((l) => l.itemId === item.id && l.staffId === staffId && l.unitPrice === price && !l.discount && optKey(l.options) === optKey(options));
      if (same) {
        key = same.key;
        return { ...c, lines: c.lines.map((l) => (l === same ? { ...l, qty: l.qty + 1 } : l)) };
      }
      key = crypto.randomUUID();
      return {
        ...c,
        lines: [...c.lines, { key, itemId: item.id, name_ar: item.name_ar, name_fr: item.name_fr, kind: item.kind, listPrice: price, unitPrice: price, qty: 1, discount: 0, staffId, ...(options?.length ? { options } : {}) }],
      };
    });
    setTimeout(() => { setFlashKey(key); cartEnd.current?.scrollIntoView({ block: "nearest" }); }, 0);
  };

  const pickStaff = (s: Staff) => {
    setCurrentStaff(s.id);
    // Tag any service line still without a barber.
    setCart((c) => ({ ...c, lines: c.lines.map((l) => (l.kind === "service" && !l.staffId ? { ...l, staffId: s.id } : l)) }));
  };

  const onCode = async (code: string) => {
    // Label printed by the shop's scale: PLU + weight (or price).
    const label = scale ? parseScaleBarcode(code, scale) : null;
    if (label) {
      const id = await findItemByPlu(ctx(), label.plu);
      const it = id ? items?.find((i) => i.id === id) : undefined;
      if (it) return add(it, "grams" in label ? { grams: label.grams } : { price: label.price });
      return usePos.getState().toast("error", t("weight.unknownPlu", { plu: label.plu }));
    }
    const item = items?.find((i) => i.barcode === code) ?? (await findItemByBarcode(ctx(), code));
    if (item?.active) add(item);
    else if (barcodeOn && canCatalog && !item) { play("tap"); setNewProduct(code); }
    else usePos.getState().toast("error", `${t(item ? "errors.item_unavailable" : "checkout.unknownBarcode")}: ${code}`);
  };
  useScanner(onCode);
  /** Enter in the search box: a code does what a scan does (scale labels and new products too), a name adds the first match. */
  const enterSearch = () => {
    const q = normalizeBarcode(search);
    if (!q) return;
    const first = visible[0];
    if (/^\d{6,}$/.test(q) && (!first || first.barcode === q)) void onCode(q);
    else if (first) add(first);
    else return;
    setSearch("");
  };
  const cats = [null, ...(categories ?? []).map((c) => c.id)];
  const goCategory = (d: number) => {
    setSearch("");
    setCat(cats[(cats.indexOf(cat) + d + cats.length) % cats.length]!);
    if (document.activeElement?.hasAttribute("data-tile")) searchRef.current?.focus();
  };

  const setLine = (key: string, patch: Partial<CartLine>) =>
    setCart((c) => ({ ...c, lines: c.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }));
  const removeLine = (key: string) => { play("remove"); setCart((c) => ({ ...c, lines: c.lines.filter((l) => l.key !== key) })); };
  const bumpQty = (l: CartLine, d: number) => {
    if (l.grams !== undefined || l.serial) return d < 0 ? removeLine(l.key) : undefined; // weighed or serial: one unit per line
    if (l.qty + d <= 0) return removeLine(l.key);
    play(d > 0 ? "add" : "remove");
    setLine(l.key, { qty: l.qty + d, discount: Math.min(l.discount, (l.qty + d) * l.unitPrice), ...(l.sent ? { sent: Math.min(l.sent, l.qty + d) } : {}) });
  };
  const hold = async () => {
    if (!cart.lines.length) return;
    const label = cart.customer?.name ?? `${fmtTime(new Date().toISOString())} · ${money(totals.total)}`;
    if (await attempt(() => holdCart(ctx(), label, cart, actor().id))) setCart(cart.table ? { ...EMPTY, table: cart.table } : EMPTY);
  };
  const canPay = cart.lines.length > 0 && !missingStaff;
  /** Kitchen units of a cart not yet sent. */
  const unsentOf = (c: Cart) => c.lines.filter((l) => kitchenSet?.has(l.itemId) && l.qty > (l.sent ?? 0));
  const unsentCount = unsentOf(cart).reduce((n, l) => n + l.qty - (l.sent ?? 0), 0);
  /** Sends what is new in the cart to the kitchen and prints the ticket. Returns the cart with the lines marked sent. */
  const sendKitchen = async (c: Cart): Promise<Cart | null> => {
    const lines = unsentOf(c);
    if (!lines.length) return c;
    const base = c.table?.name ?? c.customer?.name ?? t("kitchen.counter");
    // More dishes for an order already in the kitchen: say which one it follows.
    const label = c.kitchen ? `${base} · ${t("kitchen.followUp", { n: c.kitchen.number })}` : base;
    let res: { id: string; number: number } | null = null;
    const ok = await attempt(async () => {
      res = await sendToKitchen(ctx(), actor(), {
        label,
        lines: lines.map((l) => ({
          itemId: l.itemId, name_fr: l.name_fr, name_ar: l.name_ar, qty: l.qty - (l.sent ?? 0),
          options_fr: l.options?.length ? optionsLine(l.options, "fr") : "", options_ar: l.options?.length ? optionsLine(l.options, "ar") : "",
        })),
      });
    });
    if (!ok || !res) return null;
    const sent: { id: string; number: number } = res;
    void printKitchenTicket(sent.id, { added: !!c.kitchen });
    usePos.getState().toast("ok", t("kitchen.sent", { n: sent.number }));
    return { ...c, kitchen: c.kitchen ?? { number: sent.number }, lines: c.lines.map((l) => (kitchenSet?.has(l.itemId) ? { ...l, sent: l.qty } : l)) };
  };
  const sendNow = async () => {
    const next = await sendKitchen(cart);
    if (next && next !== cart) { play("success"); setCart(next); }
  };
  const quotesOn = modules.has(QUOTES_KEY) && canQuote;

  /** Arrow keys move between tiles; the grid is RTL-aware. */
  const moveFocus = (e: React.KeyboardEvent) => {
    const tiles = [...(gridRef.current?.querySelectorAll<HTMLButtonElement>("[data-tile]") ?? [])];
    const i = tiles.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    const cols = getComputedStyle(gridRef.current!).gridTemplateColumns.split(" ").length;
    const rtl = document.documentElement.dir === "rtl";
    const delta = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
    if (delta === undefined || e.altKey || e.ctrlKey || e.shiftKey) return;
    // At the end of a row, sideways leaves the grid (menu or cart).
    if (Math.abs(delta) === 1 && Math.floor((i + delta) / cols) !== Math.floor(i / cols)) return;
    const next = tiles[i + delta];
    if (!next && e.key !== "ArrowUp") return;
    e.preventDefault();
    if (next) next.focus();
    else searchRef.current?.focus();
  };

  useHotkeys([
    { keys: "F2|/", run: () => searchRef.current?.focus() },
    { keys: "F3", run: () => setPickCustomer(true) },
    { keys: "F4", run: () => setDiscounting(true), enabled: canDiscount && cart.lines.length > 0 },
    { keys: "F8", run: () => void hold() },
    { keys: "F9", run: () => setShowHeld(true) },
    { keys: "F6", run: () => newTab(), enabled: tabsOn },
    { keys: "F7", run: () => goTab(cycleTab(tabState).active), enabled: tabsOn && tabState.tabs.length > 1 },
    { keys: "F10", run: () => setPickTable(true), enabled: tablesOn },
    { keys: "F12|Mod+Enter", run: () => setPaying(true), enabled: canPay },
    { keys: "Alt+D", run: () => setQuoting(true), enabled: quotesOn && cart.lines.length > 0 },
    { keys: "Alt+K", run: () => void sendNow(), enabled: kitchenOn && unsentCount > 0 },
    { keys: "+", run: () => lastLine && bumpQty(lastLine, 1), enabled: !!lastLine },
    { keys: "-", run: () => lastLine && bumpQty(lastLine, -1), enabled: !!lastLine },
    { keys: "Delete", run: () => lastLine && removeLine(lastLine.key), enabled: !!lastLine },
    { keys: "Alt+ArrowUp", run: () => pickLine(-1) },
    { keys: "Alt+ArrowDown", run: () => pickLine(1) },
    { keys: "Alt+E", run: () => lastLine && setEditing(lastLine), enabled: !!lastLine },
    { keys: "Alt+X", run: () => void closeTabAt(tabState.active), enabled: tabState.tabs.length > 1 && !cart.lines.length },
    { keys: "PageDown", run: () => goCategory(1), inInput: true },
    { keys: "PageUp", run: () => goCategory(-1), inInput: true },
    ...workers.slice(0, 9).map((s, i) => ({ keys: `Alt+${i + 1}`, run: () => pickStaff(s), enabled: servicesOn })),
    // Just type: the letters land in the search box.
    { keys: "Char", run: () => { searchRef.current?.focus(); searchRef.current?.select(); return false; }, enabled: !!shift },
  ]);

  if (!shift) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
        <span className="grid size-16 place-items-center rounded-2xl bg-white text-brand-700 ring-1 ring-line"><Icon name="shift" className="size-8" /></span>
        <h2 className="mt-2 text-2xl font-bold">{t("checkout.noShift")}</h2>
        <p className="text-muted">{t("checkout.openShiftFirst")}</p>
        <Button data-tour="open-shift" variant="primary" size="lg" className="mt-2" onClick={() => usePos.getState().go("shift")}>{t("shift.open")}</Button>
      </div>
    );
  }

  return (
    <div className="flex h-full">
      {/* Catalog side */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="space-y-2 px-4 pt-3 pb-2">
          {servicesOn && workers.length > 0 && (
            <div data-tour="staff-bar" className="flex items-center gap-2 overflow-x-auto pb-0.5">
              <span className="shrink-0 pe-1 text-sm text-muted">{t("checkout.pickStaff", { staff: t(`words.staff.${vocab.staff}`) })}</span>
              {workers.map((s, i) => (
                <button
                  key={s.id}
                  data-tour={`staff-chip-${i}`}
                  onClick={() => { play("tap"); pickStaff(s); }}
                  title={i < 9 ? `Alt+${i + 1}` : undefined}
                  className={cx(
                    "flex shrink-0 items-center gap-2 rounded-full py-1.5 ps-1.5 pe-4 font-semibold transition-all",
                    currentStaff === s.id ? "bg-ink text-white shadow-md shadow-ink/20" : "bg-white text-ink ring-1 ring-line hover:ring-slate-300",
                  )}
                >
                  <span className="grid size-7 place-items-center rounded-full text-xs font-bold text-white" style={{ background: s.color }}>{s.name.slice(0, 1)}</span>
                  {s.name}
                  {i < 9 && <kbd className="hidden xl:inline-flex">{i + 1}</kbd>}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2">
            <div data-tour="search" className="relative w-56 shrink-0">
              <Input
                ref={searchRef}
                className="w-56 ps-9"
                placeholder={t("common.search")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.ctrlKey) { e.preventDefault(); if (!e.repeat) enterSearch(); }
                  else if (e.key === "Escape" && search) { e.stopPropagation(); setSearch(""); }
                  else if (!search && lastLine && (e.key === "+" || e.key === "-")) { e.preventDefault(); bumpQty(lastLine, e.key === "+" ? 1 : -1); }
                  else if (!search && lastLine && e.key === "Delete" && !e.ctrlKey) { e.preventDefault(); removeLine(lastLine.key); }
                  else if (e.key === "ArrowDown" && !e.altKey && visible.length) { e.preventDefault(); gridRef.current?.querySelector<HTMLButtonElement>("[data-tile]")?.focus(); }
                }}
              />
              <svg viewBox="0 0 24 24" className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-muted" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
              <kbd className="pointer-events-none absolute inset-y-0 end-2 my-auto hidden h-5 lg:inline-flex">F2</kbd>
            </div>
            <div className="flex gap-1 overflow-x-auto">
              <CatTab active={!cat && !search} onClick={() => { setCat(null); setSearch(""); }} label={t("common.all")} />
              {categories?.map((c) => (
                <CatTab key={c.id} active={cat === c.id && !search} color={c.color} onClick={() => { setCat(c.id); setSearch(""); }} label={lang === "ar" ? c.name_ar : c.name_fr} />
              ))}
            </div>
          </div>
        </div>
        <div ref={gridRef} onKeyDown={moveFocus} className="grid flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(148px,1fr))] content-start gap-2.5 overflow-y-auto px-4 pb-4">
          {visible.map((i, idx) => {
            const photo = photos?.get(i.id);
            return (
            <button
              key={i.id}
              data-tile
              data-tour={idx < 2 ? `tile-${idx}` : undefined}
              onClick={() => add(i)}
              className={cx(
                "group relative flex h-[92px] overflow-hidden rounded-[var(--radius-box)] bg-white text-start ring-1 ring-line transition-[transform,box-shadow] duration-100 hover:shadow-md hover:shadow-ink/5 hover:ring-slate-300 active:scale-[.97] focus-visible:ring-2 focus-visible:ring-brand-500",
                photo ? "gap-2.5 p-2" : "p-3",
              )}
            >
              <span className="absolute inset-y-0 start-0 z-10 w-1" style={{ background: i.color }} />
              {photo && <img src={photo} alt="" draggable={false} className="aspect-square h-full shrink-0 rounded-[calc(var(--radius-box)-4px)] bg-surface object-cover" />}
              <span className={cx("flex min-w-0 flex-1 flex-col justify-between", photo && "py-1 pe-1")}>
              <span className={cx("font-semibold leading-snug", photo ? "line-clamp-2 text-sm" : "line-clamp-2")}>{itemName(i, lang)}</span>
              <span className="flex items-end justify-between gap-1">
                <span className="num text-sm text-muted">{money(i.price)}{weighed?.has(i.id) && <span className="text-xs">/{t("weight.kg")}</span>}</span>
                {(() => {
                  const st = stock?.get(i.id);
                  if (!st) return null;
                  const status = stockStatus(st);
                  return (
                    <span title={t("inventory.onHand")} className={cx("num rounded-full px-1.5 text-xs font-semibold", status === "out" ? "bg-rose-100 text-rose-700" : status === "low" ? "bg-amber-100 text-amber-800" : "bg-surface text-muted")}>
                      {st.qty}
                    </span>
                  );
                })()}
              </span>
              </span>
            </button>
            );
          })}
          {visible.length === 0 && search.trim() && barcodeOn && canCatalog && /^\d{6,}$/.test(search.trim()) && (
            <button onClick={() => { setNewProduct(search.trim()); setSearch(""); }} className="col-span-full rounded-[var(--radius-box)] border-2 border-dashed border-line p-4 text-start font-semibold text-brand-700 hover:border-brand-500">
              + {t("checkout.createFromBarcode", { code: search.trim() })}
            </button>
          )}
        </div>
      </div>

      {/* Cart side: a strip of receipt paper */}
      <aside data-tour="cart" className="flex w-[372px] shrink-0 flex-col bg-white shadow-[-1px_0_0_var(--color-line)] rtl:shadow-[1px_0_0_var(--color-line)]">
        {tabsOn && (
          <TabStrip
            state={tabState}
            money={money}
            onPick={goTab}
            onNew={() => newTab()}
            onClose={closeTabAt}
          />
        )}
        {tablesOn && (
          <div className="flex items-center gap-2 px-4 pt-2">
            <button
              data-tour="table-chip"
              onClick={() => { play("tap"); setPickTable(true); }}
              className={cx(
                "flex items-center gap-2 rounded-full py-1 ps-1 pe-3 text-sm font-semibold transition-colors",
                cart.table ? "bg-amber-50 text-amber-900 ring-1 ring-amber-200" : "text-muted hover:bg-surface",
              )}
            >
              <span className={cx("grid size-7 place-items-center rounded-full", cart.table ? "bg-amber-500 text-white" : "bg-surface")}><Icon name="tables" className="size-4" /></span>
              {cart.table ? t("tables.tableN", { name: cart.table.name }) : t("checkout.pickTable")}
              <kbd className="hidden lg:inline-flex">F10</kbd>
            </button>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-2">
          <button data-tour="customer" onClick={() => { play("tap"); setPickCustomer(true); }} className="flex min-w-0 items-center gap-2 rounded-full py-1 ps-1 pe-3 text-start transition-colors hover:bg-surface">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface text-muted"><Icon name="customers" className="size-4" /></span>
            <span className="min-w-0 truncate font-semibold">
              {cart.customer ? cart.customer.name : <span className="text-muted">{t("checkout.addCustomer")}</span>}
              {cart.customer && cart.customer.balance !== 0 && <span className={cx("num ms-2 text-sm font-normal", cart.customer.balance > 0 ? "text-rose-700" : "text-emerald-700")}>{money(cart.customer.balance)}</span>}
            </span>
          </button>
          <Button data-tour="held" size="sm" variant="ghost" onClick={() => setShowHeld(true)} kbd="F9">{t("checkout.held")}</Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {lastSale && !cart.lines.length && <SaleDone sale={lastSale} />}
          {!cart.lines.length && !lastSale && (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center text-muted">
              <Icon name="checkout" className="size-10 opacity-40" />
              <p>{t("checkout.empty", { item: t(`words.item.${vocab.item}`).toLowerCase() })}</p>
            </div>
          )}
          <ul>
            {cart.lines.map((l, idx) => {
              const worker = staff?.find((s) => s.id === l.staffId);
              const needs = servicesOn && l.kind === "service" && !l.staffId;
              return (
                <li
                  key={l.key}
                  data-line={l.key}
                  onFocusCapture={() => setPicked(l.key)}
                  ref={idx === cart.lines.length - 1 ? cartEnd : undefined}
                  className={cx("group mx-2 rounded-xl px-2 py-2", needs && "bg-amber-50", l === lastLine && cart.lines.length > 1 && "ring-1 ring-brand-500/40", flashKey === l.key && "animate-flash")}
                  onAnimationEnd={() => setFlashKey(null)}
                >
                  <div className="flex items-start gap-2">
                    <button data-tour={idx === 0 ? "line-edit" : undefined} className="min-w-0 flex-1 text-start" onClick={() => { play("tap"); setEditing(l); }}>
                      <div className="truncate font-semibold">{itemName(l, lang)}</div>
                      {l.options?.length ? <div className="text-xs leading-snug text-brand-700">{optionsLine(l.options, lang)}</div> : null}
                      {l.serial && <div className="num text-xs text-brand-700" dir="ltr">{t("serials.sn")} {l.serial}</div>}
                      {l.itemId && expiries?.get(l.itemId) && expiries.get(l.itemId)! < today() && <div data-tour="expired-line" className="text-xs font-semibold text-rose-700">{t("expiry.expiredLine", { date: fmtDay(expiries.get(l.itemId)!, lang) })}</div>}
                      <div className="num text-xs text-muted">
                        {l.grams !== undefined
                          ? <>{formatWeight(l.grams, lang)} × {money(l.perKg ?? 0)}/{t("weight.kg")}</>
                          : money(l.unitPrice)}{l.unitPrice !== l.listPrice && " *"}{l.discount > 0 && ` − ${money(l.discount)}`}
                      </div>
                      {servicesOn && (
                        <div className={cx("text-xs", worker ? "text-brand-700" : "font-semibold text-amber-700")}>
                          {worker ? worker.name : t("checkout.staffRequired")}
                        </div>
                      )}
                    </button>
                    <div className="flex flex-col items-end gap-1">
                      <span className="num font-bold">{money(l.qty * l.unitPrice - l.discount)}</span>
                      {l.grams === undefined && !l.serial && <div data-tour={idx === 0 ? "line-qty" : undefined} className="flex items-center rounded-full bg-surface" dir="ltr">
                        <button aria-label="−" className="grid size-7 place-items-center rounded-full text-lg leading-none hover:bg-line" onClick={() => bumpQty(l, -1)}>−</button>
                        <span className="num w-6 text-center text-sm font-bold">{l.qty}</span>
                        <button aria-label="+" className="grid size-7 place-items-center rounded-full text-lg leading-none hover:bg-line" onClick={() => bumpQty(l, 1)}>+</button>
                      </div>}
                      {(l.grams !== undefined || l.serial) && <button aria-label={t("common.delete")} className="grid size-7 place-items-center rounded-full text-muted hover:bg-line" onClick={() => removeLine(l.key)}>×</button>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Perforated edge, then totals */}
        <div className="h-2 bg-[radial-gradient(circle_at_6px_0,transparent_4px,var(--color-surface)_4.5px)] bg-[length:12px_8px] bg-repeat-x opacity-70" />
        <div className="space-y-1 bg-surface/50 px-4 pt-2 pb-4">
          {(cart.discount > 0 || adj.length > 0 || totals.rounding !== 0) && (
            <div className="flex justify-between text-sm text-muted"><span>{t("checkout.subtotal")}</span><span className="num">{money(totals.subtotal)}</span></div>
          )}
          {adj.map((a, i) => (
            <div key={i} data-tour={i === 0 ? "promo-line" : undefined} className="flex justify-between text-sm font-semibold text-emerald-700"><span className="truncate">{a.source === "loyalty" ? "★ " : "🏷 "}{lang === "ar" ? lineNames(a.label).ar : lineNames(a.label).fr}</span><span className="num">−{money(a.amount)}</span></div>
          ))}
          {cart.discount > 0 && (
            <div className="flex justify-between text-sm text-muted"><span>{t("checkout.discount")}</span><span className="num">−{money(cart.discount)}</span></div>
          )}
          {totals.rounding !== 0 && (
            <div className="flex justify-between text-sm text-muted"><span>{t("checkout.rounding")}</span><span className="num">{money(totals.rounding)}</span></div>
          )}
          {((loyaltyOn && cart.customer && points !== null) || (promosOn && cart.lines.length > 0)) && (
            <div data-tour="rewards" className="flex flex-wrap items-center gap-1.5 py-1">
              {loyaltyOn && cart.customer && points !== null && (
                cart.redeemPoints
                  ? <button data-hotkey="Alt+L" title="Alt+L" onClick={() => setCart((c) => ({ ...c, redeemPoints: undefined }))} className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900">★ {t("loyalty.using", { n: cart.redeemPoints })} ×</button>
                  : <span className="flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs font-semibold ring-1 ring-line">★ <span className="num">{points}</span> {t("loyalty.pts")}
                      {canRedeem && canRedeem.points > 0 && <button data-hotkey="Alt+L" title="Alt+L" onClick={() => { play("add"); setCart((c) => ({ ...c, redeemPoints: canRedeem.points })); }} className="ms-1 rounded-full bg-amber-500 px-2 py-0.5 text-white">{t("loyalty.use", { n: canRedeem.points, amount: money(canRedeem.value) })}</button>}
                    </span>
              )}
              {promosOn && cart.lines.length > 0 && (
                cart.coupons?.length
                  ? <button data-hotkey="Alt+B" title="Alt+B" onClick={() => setCart((c) => ({ ...c, coupons: undefined }))} className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-900">🏷 {cart.coupons.join(", ")} ×</button>
                  : <button data-tour="coupon" data-hotkey="Alt+B" title="Alt+B" onClick={() => setCouponOpen(true)} className="rounded-full px-2.5 py-1 text-xs font-semibold text-muted ring-1 ring-line hover:bg-white">🏷 {t("promos.coupon")}</button>
              )}
            </div>
          )}
          <div className="flex items-baseline justify-between pb-1">
            <span className="font-semibold text-muted">{t("checkout.total")}</span>
            <span key={totals.total} className="num animate-pop text-[34px] leading-tight font-bold tracking-tight">{money(totals.total)}</span>
          </div>
          {cart.quote && <div className="mb-1 rounded-lg bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-800">{t(`quotes.kind.${cart.quote.kind}`)} #{cart.quote.number}</div>}
          {kitchenOn && (
            <Button data-tour="send-kitchen" size="sm" className="mb-2 w-full" variant={unsentCount ? "primary" : "secondary"} disabled={!unsentCount} onClick={() => void sendNow()} kbd="Alt+K">
              <Icon name="kitchen" className="size-4" /> {unsentCount ? t("kitchen.send", { n: unsentCount }) : cart.kitchen ? t("kitchen.allSent", { n: cart.kitchen.number }) : t("kitchen.nothing")}
            </Button>
          )}
          <div className={cx("grid gap-2 whitespace-nowrap", quotesOn ? "grid-cols-[auto_auto_auto_1fr]" : "grid-cols-[auto_auto_1fr]")}>
            <Button data-tour="hold" size="sm" disabled={!cart.lines.length} onClick={hold} kbd="F8">{t("checkout.hold")}</Button>
            <Button data-tour="cart-discount" size="sm" disabled={!canDiscount || !cart.lines.length} onClick={() => setDiscounting(true)} kbd="F4">{t("checkout.discount")}</Button>
            {quotesOn && <Button data-tour="save-quote" size="sm" disabled={!cart.lines.length} onClick={() => setQuoting(true)} title="Alt+D">{t("quotes.short")}</Button>}
            <Button hotkey="Ctrl+Delete" kbd="" title="Ctrl+Delete" size="sm" variant="ghost" className="text-rose-700" disabled={!cart.lines.length} onClick={() => { play("remove"); setCart({ ...EMPTY, table: cart.table ?? null }); }}>{t("checkout.clear")}</Button>
          </div>
          <Button data-tour="pay" variant="success" size="xl" className="mt-2 w-full" disabled={!canPay} onClick={() => setPaying(true)}>
            {t("checkout.pay")}
            <kbd className="border-white/40">F12</kbd>
          </Button>
        </div>
      </aside>

      {editing && (
        <LineEditor
          line={editing}
          staff={servicesOn ? workers : []}
          canDiscount={canDiscount}
          canOverride={canOverride}
          onClose={() => setEditing(null)}
          onSave={(patch) => { setLine(editing.key, patch); setEditing(null); }}
        />
      )}
      {paying && (
        <PayDialog
          total={totals.total}
          customer={cart.customer}
          onClose={() => setPaying(false)}
          onPaid={async (payments) => {
            try {
              const res = await createSale(ctx(), actor(), {
                lines: cart.lines.map((l) => ({
                  itemId: l.itemId, qty: l.qty, unitPrice: l.unitPrice !== l.listPrice ? l.unitPrice : undefined, discount: l.discount || undefined, staffId: l.staffId,
                  ...(l.scalePrice !== undefined ? { scalePrice: l.scalePrice } : l.grams !== undefined ? { grams: l.grams } : {}),
                  ...(l.options?.length ? { options: l.options.map((o) => o.id) } : {}),
                  ...(l.serial ? { serials: [l.serial] } : {}),
                })),
                discount: cart.discount || undefined,
                customerId: cart.customer?.id ?? null,
                payments,
                redeemPoints: cart.redeemPoints,
                coupons: cart.coupons,
              });
              const earned = loyaltyOn && cart.customer ? await salePoints(ctx().db, res.id) : 0;
              const change = payments.reduce((s, p) => s + (p.tendered !== undefined ? p.tendered - p.amount : 0), 0);
              play("success");
              // The paid tab stays on screen, empty, to show the change; switching away closes it.
              const paidTable = cart.table;
              const paidRepair = cart.repair;
              const paidQuote = cart.quote;
              const paidCart = cart;
              const paidPreorder = cart.preorder;
              setCart(EMPTY);
              if (paidTable) void attempt(() => freeTable(ctx(), actor(), paidTable.id));
              if (paidRepair) void attempt(() => markRepairDelivered(ctx(), actor(), paidRepair.id, res.id));
              if (paidQuote) void attempt(() => markQuoteConverted(ctx(), actor(), paidQuote.id, res.id));
              if (paidPreorder) void attempt(() => markPreorderPickedUp(ctx(), actor(), paidPreorder.id, res.id));
              // Fast food: what was paid but never sent goes to the kitchen now.
              if (kitchenOn) void sendKitchen(paidCart);
              setPaying(false);
              setLastSale({ ...res, change, total: totals.total, customer: paidCart.customer, points: earned });
              const hasCash = payments.some((p) => p.method === "cash");
              if (usePos.getState().printer.autoPrint) void printSale(res.id, { openDrawer: hasCash });
              setTimeout(() => searchRef.current?.focus(), 50);
              return true;
            } catch (e) {
              usePos.getState().toast("error", errorText(e));
              return false;
            }
          }}
        />
      )}
      {couponOpen && <CouponDialog onClose={() => setCouponOpen(false)} onCode={(code) => { setCouponOpen(false); setCart((c) => ({ ...c, coupons: [code] })); }} />}
      {quoting && <SaveQuoteDialog cart={cart} onClose={() => setQuoting(false)} onSaved={() => { setQuoting(false); setCart(cart.table ? { ...EMPTY, table: cart.table } : EMPTY); }} />}
      {discounting && (
        <DiscountDialog
          subtotal={totals.subtotal}
          value={cart.discount}
          onClose={() => setDiscounting(false)}
          onSave={(n) => { setCart((c) => ({ ...c, discount: n })); setDiscounting(false); }}
        />
      )}
      {pickCustomer && (
        <CustomerPicker
          onClose={() => setPickCustomer(false)}
          onPick={(c) => { setCart((x) => ({ ...x, customer: c })); setPickCustomer(false); }}
        />
      )}
      {pickTable && (
        <TablePicker
          tabs={tabState}
          current={cart.table?.id ?? null}
          onClose={() => setPickTable(false)}
          onPick={async (tb) => {
            setPickTable(false);
            if (!tb) {
              if (cart.table && !cart.lines.length) await attempt(() => freeTable(ctx(), actor(), cart.table!.id));
              setCart((c) => ({ ...c, table: null }));
              return;
            }
            const i = tabState.tabs.findIndex((c) => c.table?.id === tb.id);
            if (i >= 0) return goTab(i);
            if (tb.status !== "occupied" && !(await attempt(() => seatTable(ctx(), actor(), tb.id)))) return;
            const table = { id: tb.id, name: tb.name };
            // Moving this order to another table frees the old one.
            if (cart.table) await attempt(() => freeTable(ctx(), actor(), cart.table!.id));
            setCart((c) => ({ ...c, table }));
          }}
        />
      )}
      {pricing && (
        <PriceFirst item={pricing} onClose={() => setPricing(null)} onPriced={(price) => { const it = pricing; setPricing(null); reloadItems(); add({ ...it, price }); }} />
      )}
      {weighing && (
        <WeighDialog
          item={weighing}
          onClose={() => setWeighing(null)}
          onWeighed={(w) => { const it = weighing; setWeighing(null); add(it, w); }}
        />
      )}
      {askSerial && (
        <SerialDialog
          item={askSerial}
          warrantyMonths={serialRule?.get(askSerial.id) ?? 0}
          onClose={() => setAskSerial(null)}
          onSerial={(sn) => { const it = askSerial; setAskSerial(null); add(it, undefined, undefined, sn); }}
        />
      )}
      {pickingVariant && (
        <VariantPicker
          item={pickingVariant}
          items={items ?? []}
          stock={inventoryOn ? stock : undefined}
          onClose={() => setPickingVariant(null)}
          onPick={(v) => { setPickingVariant(null); add(v); }}
        />
      )}
      {choosing && (
        <OptionsDialog
          item={choosing.item}
          groups={choosing.groups}
          onClose={() => setChoosing(null)}
          onPicked={(opts) => { const it = choosing.item; setChoosing(null); add(it, undefined, opts); }}
        />
      )}
      {newProduct !== null && (
        <QuickProduct
          barcode={newProduct}
          onClose={() => setNewProduct(null)}
          onCreated={(item) => { setNewProduct(null); reloadItems(); reloadPhotos(); add(item); }}
        />
      )}
      {showHeld && (
        <HeldList
          onClose={() => setShowHeld(false)}
          onRecall={async (id) => {
            const held = await recallCart<Cart>(ctx(), id);
            if (held) {
              const payload = { ...EMPTY, ...held.payload, table: cart.table ?? held.payload.table ?? null };
              if (cart.lines.length && tabsOn && tabState.tabs.length < MAX_TABS) newTab({ ...payload, table: held.payload.table ?? null });
              else {
                if (cart.lines.length) await holdCart(ctx(), cart.customer?.name ?? fmtTime(new Date().toISOString()), cart, actor().id);
                setCart(payload);
              }
            }
            setShowHeld(false);
          }}
        />
      )}
    </div>
  );
}

function CatTab({ active, onClick, label, color }: { active: boolean; onClick: () => void; label: string; color?: string }) {
  return (
    <button
      onClick={() => { play("tap"); onClick(); }}
      className={cx("flex h-9 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors", active ? "bg-ink text-white" : "text-ink/75 hover:bg-white")}
    >
      {color && <span className="size-2 rounded-full" style={{ background: color }} />}
      {label}
    </button>
  );
}

/** The money moment: change due counts up in brass, big enough to read across the counter. */
function SaleDone({ sale }: { sale: { id: string; number: string; change: number; customer: Cart["customer"]; points: number } }) {
  const { t } = useTranslation();
  const [wa, setWa] = useState(false);
  const money = useMoney();
  const shown = useCountUp(sale.change);
  return (
    <div className="m-3 animate-pop rounded-2xl bg-brass-soft p-5 text-center ring-1 ring-brass/20">
      <div className="text-sm font-semibold text-brand-700">✓ {t("checkout.done")}</div>
      <div className="num text-xs text-muted">{sale.number}</div>
      {sale.change > 0 && (
        <div className="mt-3">
          <div className="text-sm text-brass">{t("checkout.change")}</div>
          <div className="num text-5xl font-bold tracking-tight text-brass">{money(shown)}</div>
        </div>
      )}
      {sale.points > 0 && <div className="mt-2 text-sm font-semibold text-amber-800">★ <span className="num">+{sale.points}</span> {t("loyalty.pts")}</div>}
      <div className="mt-3 flex justify-center gap-1">
        <Button hotkey="Ctrl+P" size="sm" variant="ghost" onClick={() => printSale(sale.id, { reprint: true })}>{t("common.reprint")}</Button>
        <Button hotkey="Alt+W" data-tour="wa-receipt" size="sm" variant="ghost" onClick={() => setWa(true)}><Icon name="whatsapp" className="size-4" /> WhatsApp</Button>
      </div>
      {wa && <WhatsAppReceipt saleId={sale.id} phone={sale.customer?.phone ?? ""} onClose={() => setWa(false)} />}
    </div>
  );
}

function useCountUp(target: number, ms = 420): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { setV(target); return; }
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / ms);
      setV(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

function LineEditor({ line, staff, canDiscount, canOverride, onClose, onSave }: {
  line: CartLine;
  staff: Staff[];
  canDiscount: boolean;
  canOverride: boolean;
  onClose: () => void;
  onSave: (p: Partial<CartLine>) => void;
}) {
  const { t, i18n } = useTranslation();
  const [price, setPrice] = useState<number | null>(line.unitPrice);
  const [discount, setDiscount] = useState<number | null>(line.discount);
  const [staffId, setStaffId] = useState(line.staffId);
  // Weighed goods and serial numbers are one line per unit.
  const countable = line.grams === undefined && !line.serial;
  const [qty, setQty] = useState<number | null>(line.qty);
  const count = Math.max(1, qty ?? line.qty);
  const max = count * (price ?? 0);
  const save = () => onSave({
    ...(countable ? { qty: count, ...(line.sent ? { sent: Math.min(line.sent, count) } : {}) } : {}),
    unitPrice: price ?? line.listPrice, discount: Math.min(discount ?? 0, max), staffId,
  });
  return (
    <Modal
      title={i18n.language === "ar" ? line.name_ar : line.name_fr}
      onClose={onClose}
      footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" onClick={save}>{t("common.save")}</Button></>}
    >
      <div className="space-y-4">
        {staff.length > 0 && (
          <Field label={t("checkout.lineStaff")}>
            <div className="flex flex-wrap gap-2">
              {staff.map((s) => (
                <button key={s.id} onClick={() => { play("tap"); setStaffId(s.id); }} className={cx("rounded-full px-3 py-1.5 font-semibold transition-colors", staffId === s.id ? "bg-ink text-white" : "bg-white ring-1 ring-line")}>{s.name}</button>
              ))}
            </div>
          </Field>
        )}
        <div className={cx("grid gap-3", countable ? "grid-cols-3" : "grid-cols-2")}>
          {countable && <Field label={t("common.qty")}><MoneyInput autoFocus value={qty} onChange={setQty} onEnter={save} /></Field>}
          <div data-tour="line-price"><Field label={t("checkout.priceOverride")}><MoneyInput onEnter={save} value={price} onChange={setPrice} className={!canOverride ? "bg-surface" : ""} /></Field></div>
          <div data-tour="line-discount"><Field label={t("checkout.lineDiscount")}><MoneyInput onEnter={save} value={discount} onChange={setDiscount} /></Field></div>
        </div>
        {(!canOverride || !canDiscount) && <p className="text-xs text-muted">{t("errors.forbidden")}: {[!canOverride && t("checkout.priceOverride"), !canDiscount && t("checkout.discount")].filter(Boolean).join(", ")}</p>}
      </div>
    </Modal>
  );
}

function PayDialog({ total, customer, onClose, onPaid }: {
  total: number;
  customer: Cart["customer"];
  onClose: () => void;
  onPaid: (p: PaymentInput[]) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const money = useMoney();
  const canCredit = useCan("sale.credit");
  const [payments, setPayments] = useState<PaymentInput[]>([]);
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [given, setGiven] = useState<number | null>(null);
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);

  const paid = payments.reduce((s, p) => s + p.amount, 0);
  const remaining = total - paid;
  const quick = quickCashOptions(remaining);
  const methods: PaymentMethod[] = ["cash", "transfer", ...(canCredit ? (["credit"] as const) : [])];
  const creditBlocked = method === "credit" && !customer;
  // Money already paid in advance (repair deposit, pre-order) sits on the customer's account as a negative balance.
  const advance = customer && customer.balance < 0 && !payments.some((p) => p.method === "credit") ? Math.min(-customer.balance, remaining) : 0;
  const change = method === "cash" && given !== null && given > remaining ? given - remaining : 0;
  const short = method === "cash" && given !== null && given > 0 && given < remaining;

  const finish = async (list: PaymentInput[]) => {
    setBusy(true);
    const ok = await onPaid(list);
    if (!ok) setBusy(false);
  };

  /** Adds a payment; cash may exceed what is left (change), other methods are capped. */
  const addPayment = (amount: number) => {
    if (busy || amount <= 0 || creditBlocked) return;
    const p: PaymentInput = method === "cash"
      ? { method, amount: Math.min(amount, remaining), tendered: amount }
      : { method, amount: Math.min(amount, remaining), reference: reference || undefined };
    const list = [...payments, p];
    setGiven(null);
    setReference("");
    if (list.reduce((s, x) => s + x.amount, 0) === total) void finish(list);
    else { play("add"); setPayments(list); }
  };
  // A free ticket (everything discounted) has nothing to pay: Enter closes it like the button does.
  const submit = () => (total === 0 && !busy ? void finish([]) : addPayment(given ?? remaining));

  const keys: Parameters<typeof useHotkeys>[0] = [
    { keys: "F5", run: () => addPayment(remaining) },
    ...quick.slice(1, 4).map((v, i) => ({ keys: `F${6 + i}`, run: () => addPayment(v) })),
    ...methods.map((m, i) => ({ keys: `Alt+${i + 1}`, run: () => { play("tap"); setMethod(m); setGiven(null); } })),
  ];

  return (
    <Modal title={t("checkout.payTitle")} onClose={onClose} wide>
      <Keys bindings={keys} />
      <div className="grid gap-6 md:grid-cols-[1fr_1.1fr]">
        <div className="space-y-4">
          <div data-tour="pay-due" className="rounded-2xl bg-ink p-5 text-white">
            <div className="text-sm text-white/60">{payments.length ? t("checkout.remaining") : t("checkout.due")}</div>
            <div key={remaining} className="num animate-pop text-5xl font-bold tracking-tight">{money(remaining)}</div>
            {payments.length > 0 && (
              <ul className="mt-3 space-y-1 border-t border-white/10 pt-3 text-sm">
                {payments.map((p, i) => (
                  <li key={i} className="flex animate-rise justify-between text-white/80">
                    <span>{t(`checkout.${p.method}`)}</span>
                    <span className="num">{money(p.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {advance > 0 && (
            <button
              data-tour="use-advance"
              data-hotkey="Alt+A"
              title="Alt+A"
              onClick={() => {
                play("add");
                const list = [...payments, { method: "credit" as const, amount: advance }];
                if (list.reduce((s, x) => s + x.amount, 0) === total) void finish(list); else setPayments(list);
              }}
              className="flex w-full items-center justify-between gap-3 rounded-xl bg-emerald-50 p-3 text-start ring-1 ring-emerald-200 hover:bg-emerald-100"
            >
              <span>
                <span className="block text-sm font-bold text-emerald-900">{t("checkout.advance", { amount: money(-customer!.balance) })}</span>
                <span className="block text-xs text-emerald-800">{t("checkout.advanceHint")}</span>
              </span>
              <span className="num shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white">−{money(advance)}</span>
            </button>
          )}
          <div data-tour="pay-methods" className="grid grid-cols-3 gap-2">
            {methods.map((m, i) => (
              <button
                key={m}
                onClick={() => { play("tap"); setMethod(m); setGiven(null); }}
                className={cx("relative rounded-xl p-3 text-sm font-bold transition-all", method === m ? "bg-brand-50 text-brand-800 ring-2 ring-brand-600" : "bg-white ring-1 ring-line hover:ring-slate-300")}
              >
                {t(`checkout.${m}`)}
                <kbd className="absolute top-1 end-1 hidden scale-90 lg:inline-flex">Alt+{i + 1}</kbd>
              </button>
            ))}
          </div>
          <p className="text-xs text-muted">{t("checkout.splitHint")}</p>
        </div>

        <div className="space-y-3">
          {method === "cash" && (
            <div data-tour="quick-cash" className="grid grid-cols-3 gap-2">
              {quick.map((v, i) => (
                <Button key={v} size="xl" variant={i === 0 ? "primary" : "secondary"} disabled={busy} onClick={() => addPayment(v)} className="relative">
                  <span className="num text-lg">{i === 0 ? t("checkout.exact") : money(v)}</span>
                  {i < 4 && <kbd className="absolute top-1 end-1 hidden scale-90 lg:inline-flex">F{5 + i}</kbd>}
                </Button>
              ))}
            </div>
          )}
          {method === "transfer" && (
            <Field label={t("checkout.reference")}><Input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
          )}
          {method === "credit" && (
            creditBlocked ? (
              <p className="rounded-xl bg-amber-50 p-4 font-semibold text-amber-800">{t("checkout.needCustomer")}</p>
            ) : (
              <div className="rounded-xl bg-surface p-3 text-sm">
                <div className="font-bold">{customer!.name}</div>
                <div>{t("checkout.balance")}: <span className="num">{money(customer!.balance)}</span></div>
                {customer!.credit_limit !== null && <div>{t("checkout.creditLimit")}: <span className="num">{money(customer!.credit_limit)}</span></div>}
              </div>
            )
          )}
          <div data-tour="given">
            <Field label={method === "cash" ? t("checkout.given") : t("common.amount")}>
              <MoneyInput autoFocus value={given} onChange={setGiven} onEnter={submit} placeholder={String(remaining)} className="h-14 text-3xl" />
            </Field>
          </div>
          <div className={cx("grid transition-all duration-200", change > 0 ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
            <div className="overflow-hidden">
              <div className="rounded-2xl bg-brass-soft p-3 text-center ring-1 ring-brass/20">
                <div className="text-sm text-brass">{t("checkout.change")}</div>
                <div className="num text-5xl font-bold tracking-tight text-brass">{money(change)}</div>
              </div>
            </div>
          </div>
          {short && <p className="text-sm text-muted">{t("checkout.remaining")}: <span className="num font-semibold">{money(remaining - (given ?? 0))}</span></p>}
          <Button data-tour="confirm-pay" variant="success" size="xl" className="w-full" disabled={busy || creditBlocked || total < 0} onClick={total === 0 ? () => finish([]) : submit}>
            {t("checkout.confirmPay")}
            <kbd className="border-white/40">Enter</kbd>
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function CouponDialog({ onClose, onCode }: { onClose: () => void; onCode: (code: string) => void }) {
  const { t } = useTranslation();
  const [code, setCode] = useState("");
  const ok = /^[A-Za-z0-9-]{3,20}$/.test(code.trim());
  return (
    <Modal title={t("promos.coupon")} onClose={onClose} footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" disabled={!ok} onClick={() => onCode(code.trim().toUpperCase())}>{t("common.confirm")}</Button></>}>
      <Field label={t("promos.couponCode")}><Input autoFocus dir="ltr" className="h-12 text-xl uppercase" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && ok) { e.preventDefault(); onCode(code.trim().toUpperCase()); } }} /></Field>
    </Modal>
  );
}

function CustomerPicker({ onClose, onPick }: { onClose: () => void; onPick: (c: Cart["customer"]) => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const [q, setQ] = useState("");
  const [list] = useLoad(() => listCustomers(ctx(), { search: q }), [q]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  return (
    <Modal title={t("checkout.customer")} onClose={onClose} footer={<Button variant="ghost" onClick={() => onPick(null)}>{t("common.none")}</Button>}>
      {creating ? (
        <div className="space-y-3">
          <Field label={t("common.name")}><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label={t("common.phone")}><Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setCreating(false)}>{t("common.back")}</Button>
            <Button variant="primary" disabled={!name.trim()} onClick={async () => {
              let id = "";
              if (await attempt(async () => { id = await saveCustomer(ctx(), actor(), { name, phone }); })) onPick({ id, name, phone, balance: 0, credit_limit: null });
            }}>{t("common.save")}</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex gap-2">
            <div className="flex-1" data-tour="customer-search"><Input data-search autoFocus placeholder={t("common.search")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <Button hotkey="Alt+N|Insert" data-tour="customer-new" variant="primary" onClick={() => { setCreating(true); setName(/\d/.test(q) ? "" : q); setPhone(/\d/.test(q) ? q : ""); }}>+ {t("customers.new")}</Button>
          </div>
          <ul className="max-h-80 divide-y divide-line overflow-y-auto rounded-xl ring-1 ring-line">
            {list?.map((c) => (
              <li key={c.id}>
                <button data-row className="flex w-full justify-between px-3 py-2 text-start hover:bg-surface" onClick={() => { play("tap"); onPick(c); }}>
                  <span><b>{c.name}</b> <span className="num text-sm text-muted">{c.phone}</span></span>
                  {c.balance !== 0 && <span className="num font-semibold text-rose-700">{money(c.balance)}</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}

function HeldList({ onClose, onRecall }: { onClose: () => void; onRecall: (id: string) => void }) {
  const { t } = useTranslation();
  const [held] = useLoad(() => listHeldCarts<Cart>(ctx()), []);
  return (
    <Modal title={t("checkout.held")} onClose={onClose}>
      {!held?.length && <p className="text-center text-muted">{t("common.none")}</p>}
      <ul className="divide-y divide-line">
        {held?.map((h) => (
          <li key={h.id} className="flex items-center justify-between py-2">
            <span><b>{h.label}</b> <span className="text-sm text-muted">· {h.payload.lines.length} · {fmtTime(h.created_at)}</span></span>
            <Button variant="primary" size="sm" onClick={() => onRecall(h.id)}>{t("checkout.recall")}</Button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function DiscountDialog({ subtotal, value, onClose, onSave }: { subtotal: number; value: number; onClose: () => void; onSave: (n: number) => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const [amount, setAmount] = useState<number | null>(value || null);
  const pct = (p: number) => setAmount(Math.round((subtotal * p) / 100));
  return (
    <Modal
      title={t("checkout.discount")}
      onClose={onClose}
      footer={<><Button onClick={() => onSave(0)}>{t("common.none")}</Button><Button variant="primary" onClick={() => onSave(Math.max(0, Math.min(amount ?? 0, subtotal)))}>{t("common.save")}</Button></>}
    >
      <div className="space-y-3">
        <div className="text-sm text-muted">{t("checkout.subtotal")}: <span className="num font-semibold">{money(subtotal)}</span></div>
        <MoneyInput autoFocus value={amount} onChange={setAmount} className="h-14 text-2xl" />
        <div className="grid grid-cols-4 gap-2">
          {[5, 10, 15, 20].map((p, i) => <Button key={p} hotkey={`F${5 + i}`} onClick={() => pct(p)}>{p}%</Button>)}
        </div>
      </div>
    </Modal>
  );
}

/** Weighed goods: type the weight (kg, or "750g"), or the amount the customer asks for. */
function WeighDialog({ item, onClose, onWeighed }: { item: Item; onClose: () => void; onWeighed: (w: { grams: number }) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const [mode, setMode] = useState<"weight" | "amount">("weight");
  const [raw, setRaw] = useState("");
  const [amount, setAmount] = useState<number | null>(null);
  const grams = mode === "weight"
    ? parseWeightInput(raw)
    : amount && item.price > 0 ? Math.round((amount * 1000) / item.price) : null;
  const ok = grams !== null && grams > 0 && grams <= 100_000;
  const submit = () => { if (ok) onWeighed({ grams: grams! }); };
  return (
    <Modal
      title={itemName(item, lang)}
      onClose={onClose}
      footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" disabled={!ok} onClick={submit}>{t("weight.add")}</Button></>}
    >
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="text-sm text-muted">{t("weight.perKg", { price: money(item.price) })}</div>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-surface p-1">
          {(["weight", "amount"] as const).map((m) => (
            <button key={m} type="button" onClick={() => setMode(m)} className={cx("rounded-lg py-1.5 font-semibold", mode === m ? "bg-white shadow-sm" : "text-muted")}>{t(`weight.by.${m}`)}</button>
          ))}
        </div>
        {mode === "weight" ? (
          <>
            <div className="relative">
              <Input autoFocus inputMode="decimal" dir="ltr" placeholder="1,250" className="num h-14 pe-14 text-2xl" value={raw} onChange={(e) => setRaw(e.target.value)} />
              <span className="absolute inset-y-0 end-4 grid place-items-center text-muted">{t("weight.kg")}</span>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {[250, 500, 1000, 2000].map((g) => <Button key={g} onClick={() => setRaw(g < 1000 ? `${g}g` : String(g / 1000))}>{formatWeight(g, lang)}</Button>)}
            </div>
          </>
        ) : (
          <MoneyInput autoFocus value={amount} onChange={setAmount} className="h-14 text-2xl" />
        )}
        <div className="flex items-baseline justify-between rounded-xl bg-ink px-4 py-3 text-white">
          <span>{ok ? formatWeight(grams!, lang) : "—"}</span>
          <span className="num text-2xl font-bold">{ok ? money(weighPrice(item.price, grams!)) : ""}</span>
        </div>
      </form>
    </Modal>
  );
}

/** One tab per customer (or table). Empty tabs show a close button; full ones must be paid, held or cleared. */
function TabStrip({ state, money, onPick, onNew, onClose }: {
  state: Tabs;
  money: (n: number) => string;
  onPick: (i: number) => void;
  onNew: () => void;
  onClose: (i: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <div data-tour="cart-tabs" className="flex items-end gap-1 overflow-x-auto bg-surface/70 px-2 pt-2 shadow-[inset_0_-1px_0_var(--color-line)]">
      {state.tabs.map((c, i) => {
        const active = i === state.active;
        const n = cartCount(c);
        const label = c.table ? t("tables.tableN", { name: c.table.name }) : c.customer?.name ?? t("checkout.customerN", { n: i + 1 });
        const total = c.lines.reduce((s, l) => s + l.qty * l.unitPrice - l.discount, 0) - c.discount;
        return (
          <div
            key={i}
            ref={active ? (el) => el?.scrollIntoView({ block: "nearest", inline: "nearest" }) : undefined}
            className={cx(
              "group relative flex min-w-[92px] max-w-[150px] shrink-0 items-center rounded-t-xl transition-colors",
              active ? "bg-white shadow-[0_-1px_0_var(--color-line),1px_0_0_var(--color-line),-1px_0_0_var(--color-line)]" : "hover:bg-white/60",
            )}
          >
            <button
              data-tour={i === 0 ? "cart-tab-0" : undefined}
              onClick={() => onPick(i)}
              className="flex min-w-0 flex-1 flex-col px-3 py-1.5 text-start"
            >
              <span className={cx("flex items-center gap-1.5 truncate text-sm font-semibold", !active && "text-ink/70")}>
                {c.table && <span className="size-1.5 shrink-0 rounded-full bg-amber-500" />}
                <span className="truncate">{label}</span>
              </span>
              <span className="num truncate text-[11px] text-muted">{n ? `${n} · ${money(total)}` : t("checkout.tabEmpty")}</span>
            </button>
            {!c.lines.length && state.tabs.length > 1 && (
              <button
                aria-label={t("common.close")}
                onClick={(e) => { e.stopPropagation(); onClose(i); }}
                className="me-1 grid size-5 shrink-0 place-items-center rounded-full text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:bg-line focus-visible:opacity-100"
              >
                ×
              </button>
            )}
            {active && <span className="absolute inset-x-3 top-0 h-0.5 rounded-full bg-brand-600" />}
          </div>
        );
      })}
      <button
        data-tour="cart-tab-new"
        onClick={onNew}
        disabled={state.tabs.length >= MAX_TABS}
        title={`${t("checkout.newTab")} (F6)`}
        className="mb-1 ms-0.5 flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-sm font-semibold text-brand-700 hover:bg-white disabled:opacity-40"
      >
        <Icon name="plus" className="size-4" />
        <kbd className="hidden xl:inline-flex">F6</kbd>
      </button>
    </div>
  );
}

const TABLE_TONE: Record<DiningTable["status"], string> = {
  free: "bg-emerald-50 text-emerald-900 ring-emerald-200 hover:ring-emerald-400",
  occupied: "bg-amber-50 text-amber-900 ring-amber-200 hover:ring-amber-400",
  reserved: "bg-sky-50 text-sky-900 ring-sky-200 hover:ring-sky-400",
};

function TablePicker({ tabs, current, onClose, onPick }: {
  tabs: Tabs;
  current: string | null;
  onClose: () => void;
  onPick: (t: DiningTable | null) => void;
}) {
  const { t } = useTranslation();
  const [tables] = useLoad(() => listTables(ctx()), []);
  return (
    <Modal
      title={t("checkout.pickTable")}
      onClose={onClose}
      footer={<>
        {current && <Button variant="ghost" className="me-auto" onClick={() => onPick(null)}>{t("checkout.noTable")}</Button>}
        <Button onClick={() => { onClose(); usePos.getState().go("tables"); }}>{t("tables.floor")}</Button>
      </>}
    >
      {tables && !tables.length && <p className="text-center text-muted">{t("tables.empty")}</p>}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">
        {tables?.map((tb) => {
          const hasTab = tabs.tabs.some((c) => c.table?.id === tb.id);
          return (
            <button
              key={tb.id}
              onClick={() => { play("tap"); onPick(tb); }}
              className={cx("relative flex h-20 flex-col items-center justify-center rounded-xl ring-1 transition-all", TABLE_TONE[tb.status], current === tb.id && "ring-2 ring-ink")}
            >
              <span className="text-xl font-bold">{tb.name}</span>
              <span className="text-xs">{t(`tables.status.${tb.status}`)}{tb.status === "reserved" && tb.reserved_at ? ` · ${tb.reserved_at}` : ""}</span>
              {hasTab && <span className="absolute top-1.5 end-1.5 size-2 rounded-full bg-amber-500" />}
            </button>
          );
        })}
      </div>
    </Modal>
  );
}

/** An unknown barcode was scanned: create the product in a few seconds and sell it right away. */
function QuickProduct({ barcode, onClose, onCreated }: { barcode: string; onClose: () => void; onCreated: (item: Item) => void }) {
  const { t, i18n } = useTranslation();
  const [categories] = useLoad(() => listCategories(ctx()), []);
  const [name, setName] = useState("");
  const [price, setPrice] = useState<number | null>(null);
  const [categoryId, setCategoryId] = useState<string>("");
  const [photo, setPhoto] = useState<string | null>(null);
  // A barcode from the starter list comes with its name and shelf.
  const [known, setKnown] = useState<ReturnType<typeof starterProduct>>(null);
  useEffect(() => {
    let alive = true;
    void starterData().then((d) => {
      const p = starterProduct(d, barcode);
      if (!alive || !p) return;
      setKnown(p);
      setName((n) => n || (i18n.language === "ar" ? p.name_ar : p.name_fr));
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barcode]);
  useEffect(() => {
    if (!known || categoryId || !categories) return;
    const c = categories.find((x) => x.name_fr === known.category.fr || x.name_ar === known.category.ar);
    if (c) setCategoryId(c.id);
  }, [known, categories, categoryId]);
  const save = async () => {
    if (!name.trim() || price === null) return;
    let item: Item | undefined;
    const ok = await attempt(async () => {
      const lang = i18n.language as "ar" | "fr";
      // The starter list's shelf is created the first time it is needed.
      let catId = categoryId;
      if (!catId && known && !categories?.some((c) => c.name_fr === known.category.fr || c.name_ar === known.category.ar)) catId = await saveCategory(ctx(), actor(), { name_fr: known.category.fr, name_ar: known.category.ar, color: known.category.color });
      const color = categories?.find((c) => c.id === catId)?.color ?? known?.category.color;
      // The other language comes from the list when the name was kept as suggested.
      const suggested = known && name.trim() === (lang === "ar" ? known.name_ar : known.name_fr);
      const id = await saveItem(ctx(), actor(), {
        category_id: catId || null,
        name_ar: lang === "ar" ? name : suggested ? known.name_ar : "",
        name_fr: lang === "fr" ? name : suggested ? known.name_fr : "",
        kind: "product",
        price,
        barcode,
        color,
      });
      if (photo) await setItemPhoto(ctx(), actor(), id, photo);
      item = await findItemByBarcode(ctx(), barcode);
    }, t("common.saved"));
    if (ok && item) onCreated(item);
  };
  return (
    <Modal
      title={t("checkout.newProductTitle")}
      onClose={onClose}
      footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" disabled={!name.trim() || price === null} onClick={save}>{t("checkout.createAndAdd")}</Button></>}
    >
      <div className="space-y-3">
        <div className="flex items-center gap-2 rounded-xl bg-surface px-3 py-2 text-sm">
          <Icon name="barcode" className="size-5 text-muted" />
          <span className="num font-semibold" dir="ltr">{barcode}</span>
          <span className="ms-auto text-muted">{known ? t("starter.known") : t("checkout.unknownBarcode")}</span>
        </div>
        <div className="flex gap-3">
          <PhotoPicker value={photo} onChange={setPhoto} size="sm" />
          <div className="min-w-0 flex-1 space-y-3">
            <Field label={t("common.name")}><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("common.price")}><MoneyInput value={price} onChange={setPrice} onEnter={save} /></Field>
              <Field label={t("common.category")}>
                <select className="h-11 w-full rounded-xl bg-white px-3 ring-1 ring-line" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                  <option value="">{t("catalog.noCategory")}</option>
                  {categories?.map((c) => <option key={c.id} value={c.id}>{i18n.language === "ar" ? c.name_ar : c.name_fr}</option>)}
                </select>
              </Field>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
