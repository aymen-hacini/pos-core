import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { itemName, listCategories, listItems, type Item } from "../../core/catalog";
import { listCustomers, saveCustomer, type Customer } from "../../core/customers";
import { holdCart, listHeldCarts, recallCart } from "../../core/held";
import { quickCashOptions } from "../../core/money";
import { PRESETS } from "../../core/presets";
import { computeTotals, createSale, type PaymentInput, type PaymentMethod } from "../../core/sales";
import { listStaff, type Staff } from "../../core/staff";
import { INVENTORY_KEY, stockMap, stockStatus } from "../../modules/inventory";
import { SERVICES_KEY } from "../../modules/services";
import { attempt, Button, cx, errorText, Field, Input, Modal, MoneyInput, useLoad, useMoney, fmtTime } from "../components/kit";
import { Icon } from "../components/icons";
import { useHotkeys } from "../shortcuts";
import { play } from "../sound";
import { TOUR_EVENT } from "../tour/Tour";
import { printSale } from "../print";
import { actor, ctx, useCan, usePos } from "../store";

interface CartLine {
  key: string;
  itemId: string;
  name_ar: string;
  name_fr: string;
  kind: "product" | "service";
  listPrice: number;
  unitPrice: number;
  qty: number;
  discount: number;
  staffId: string | null;
}

interface Cart {
  lines: CartLine[];
  discount: number;
  customer: Pick<Customer, "id" | "name" | "balance" | "credit_limit"> | null;
}

const EMPTY: Cart = { lines: [], discount: 0, customer: null };
const STORAGE_KEY = "pos.cart";

/** The cart survives a power cut or restart: it is mirrored to localStorage. */
function readCart(): Cart {
  try {
    return { ...EMPTY, ...(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") ?? {}) };
  } catch {
    return EMPTY;
  }
}

// Lessons put the real cart aside and bring it back afterwards, whichever screen is open.
// Registered once at module load, before any screen's listener, so it sees the real cart first.
const TOUR_STASH = `${STORAGE_KEY}.tour`;
window.addEventListener(TOUR_EVENT, (e) => {
  const kind = (e as CustomEvent<string>).detail;
  if (kind === "start" && localStorage.getItem(TOUR_STASH) === null) {
    localStorage.setItem(TOUR_STASH, localStorage.getItem(STORAGE_KEY) ?? JSON.stringify(EMPTY));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(EMPTY));
  }
  if (kind === "end") {
    const saved = localStorage.getItem(TOUR_STASH);
    if (saved !== null) localStorage.setItem(STORAGE_KEY, saved);
    localStorage.removeItem(TOUR_STASH);
  }
});
// If the app was closed in the middle of a lesson, restore the real cart on next start.
if (localStorage.getItem(TOUR_STASH) !== null) {
  localStorage.setItem(STORAGE_KEY, localStorage.getItem(TOUR_STASH)!);
  localStorage.removeItem(TOUR_STASH);
}

function usePersistentCart(): [Cart, (c: Cart | ((c: Cart) => Cart)) => void] {
  const [cart, setCart] = useState<Cart>(readCart);
  useEffect(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(cart)), [cart]);
  return [cart, setCart];
}

/** USB barcode scanners type fast and end with Enter; detect that outside of inputs. */
function useScanner(onScan: (code: string) => void) {
  const buf = useRef({ text: "", last: 0 });
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
      const now = Date.now();
      if (now - buf.current.last > 60) buf.current.text = "";
      buf.current.last = now;
      if (e.key === "Enter") {
        if (buf.current.text.length >= 4) onScan(buf.current.text);
        buf.current.text = "";
      } else if (e.key.length === 1) {
        buf.current.text += e.key;
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onScan]);
}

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
  const canDiscount = useCan("sale.discount");
  const canOverride = useCan("sale.price_override");

  const [categories] = useLoad(() => listCategories(ctx()), []);
  const [items] = useLoad(() => listItems(ctx()), []);
  const [staff] = useLoad(() => listStaff(ctx()), []);
  const workers = staff ?? [];
  const [cat, setCat] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [cart, setCart] = usePersistentCart();
  const [currentStaff, setCurrentStaff] = useState<string | null>(null);
  const [editing, setEditing] = useState<CartLine | null>(null);
  const [paying, setPaying] = useState(false);
  const [discounting, setDiscounting] = useState(false);
  const [pickCustomer, setPickCustomer] = useState(false);
  const [showHeld, setShowHeld] = useState(false);
  const [lastSale, setLastSale] = useState<{ id: string; number: string; change: number } | null>(null);
  const [stock] = useLoad(() => (inventoryOn ? stockMap(ctx().db) : Promise.resolve(new Map<string, { qty: number; min_qty: number }>())), [inventoryOn, lastSale?.id]);
  const [flashKey, setFlashKey] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const cartEnd = useRef<HTMLLIElement>(null);

  // A lesson may end while this screen is closed; pick the restored cart up then.
  useEffect(() => {
    const h = (e: Event) => {
      const kind = (e as CustomEvent<string>).detail;
      if (kind === "start") { setCart(EMPTY); setLastSale(null); }
      if (kind === "end") setCart(readCart());
    };
    window.addEventListener(TOUR_EVENT, h);
    return () => window.removeEventListener(TOUR_EVENT, h);
  }, [setCart]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (items ?? []).filter((i) =>
      q ? i.name_ar.includes(q) || i.name_fr.toLowerCase().includes(q) || i.barcode === q : !cat || i.category_id === cat,
    );
  }, [items, cat, search]);

  const totals = computeTotals(cart.lines, cart.discount, shop.rounding_step);
  const missingStaff = servicesOn && cart.lines.some((l) => l.kind === "service" && !l.staffId);
  const lastLine = cart.lines[cart.lines.length - 1];

  const add = (item: Item) => {
    setLastSale(null);
    play("add");
    let key = "";
    setCart((c) => {
      const staffId = servicesOn ? currentStaff : null;
      const same = c.lines.find((l) => l.itemId === item.id && l.staffId === staffId && l.unitPrice === item.price && !l.discount);
      if (same) {
        key = same.key;
        return { ...c, lines: c.lines.map((l) => (l === same ? { ...l, qty: l.qty + 1 } : l)) };
      }
      key = crypto.randomUUID();
      return {
        ...c,
        lines: [...c.lines, { key, itemId: item.id, name_ar: item.name_ar, name_fr: item.name_fr, kind: item.kind, listPrice: item.price, unitPrice: item.price, qty: 1, discount: 0, staffId }],
      };
    });
    setTimeout(() => { setFlashKey(key); cartEnd.current?.scrollIntoView({ block: "nearest" }); }, 0);
  };

  const pickStaff = (s: Staff) => {
    setCurrentStaff(s.id);
    // Tag any service line still without a barber.
    setCart((c) => ({ ...c, lines: c.lines.map((l) => (l.kind === "service" && !l.staffId ? { ...l, staffId: s.id } : l)) }));
  };

  useScanner((code) => {
    const item = items?.find((i) => i.barcode === code);
    if (item) add(item);
    else usePos.getState().toast("error", `${t("errors.item_unavailable")}: ${code}`);
  });

  const setLine = (key: string, patch: Partial<CartLine>) =>
    setCart((c) => ({ ...c, lines: c.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }));
  const removeLine = (key: string) => { play("remove"); setCart((c) => ({ ...c, lines: c.lines.filter((l) => l.key !== key) })); };
  const bumpQty = (l: CartLine, d: number) => {
    if (l.qty + d <= 0) return removeLine(l.key);
    play(d > 0 ? "add" : "remove");
    setLine(l.key, { qty: l.qty + d, discount: Math.min(l.discount, (l.qty + d) * l.unitPrice) });
  };
  const hold = async () => {
    if (!cart.lines.length) return;
    const label = cart.customer?.name ?? `${fmtTime(new Date().toISOString())} · ${money(totals.total)}`;
    if (await attempt(() => holdCart(ctx(), label, cart, actor().id))) setCart(EMPTY);
  };
  const canPay = cart.lines.length > 0 && !missingStaff;

  /** Arrow keys move between tiles; the grid is RTL-aware. */
  const moveFocus = (e: React.KeyboardEvent) => {
    const tiles = [...(gridRef.current?.querySelectorAll<HTMLButtonElement>("[data-tile]") ?? [])];
    const i = tiles.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    const cols = getComputedStyle(gridRef.current!).gridTemplateColumns.split(" ").length;
    const rtl = document.documentElement.dir === "rtl";
    const delta = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
    if (delta === undefined) return;
    e.preventDefault();
    const next = tiles[i + delta];
    if (next) next.focus();
    else if (e.key === "ArrowUp") searchRef.current?.focus();
  };

  useHotkeys([
    { keys: "F2|/", run: () => searchRef.current?.focus() },
    { keys: "F3", run: () => setPickCustomer(true) },
    { keys: "F4", run: () => setDiscounting(true), enabled: canDiscount && cart.lines.length > 0 },
    { keys: "F8", run: () => void hold() },
    { keys: "F9", run: () => setShowHeld(true) },
    { keys: "F12|Mod+Enter", run: () => setPaying(true), enabled: canPay },
    { keys: "+", run: () => lastLine && bumpQty(lastLine, 1), enabled: !!lastLine },
    { keys: "-", run: () => lastLine && bumpQty(lastLine, -1), enabled: !!lastLine },
    { keys: "Delete", run: () => lastLine && removeLine(lastLine.key), enabled: !!lastLine },
    ...workers.slice(0, 9).map((s, i) => ({ keys: `Alt+${i + 1}`, run: () => pickStaff(s), enabled: servicesOn })),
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
            <div className="relative w-56 shrink-0">
              <Input
                ref={searchRef}
                className="w-56 ps-9"
                placeholder={t("common.search")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && visible[0]) { add(visible[0]); setSearch(""); }
                  else if (e.key === "Escape" && search) { e.stopPropagation(); setSearch(""); }
                  else if (!search && lastLine && (e.key === "+" || e.key === "-")) { e.preventDefault(); bumpQty(lastLine, e.key === "+" ? 1 : -1); }
                  else if (e.key === "ArrowDown") { e.preventDefault(); gridRef.current?.querySelector<HTMLButtonElement>("[data-tile]")?.focus(); }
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
          {visible.map((i, idx) => (
            <button
              key={i.id}
              data-tile
              data-tour={idx < 2 ? `tile-${idx}` : undefined}
              onClick={() => add(i)}
              className="group relative flex h-[92px] flex-col justify-between overflow-hidden rounded-[var(--radius-box)] bg-white p-3 text-start ring-1 ring-line transition-[transform,box-shadow] duration-100 hover:shadow-md hover:shadow-ink/5 hover:ring-slate-300 active:scale-[.97] focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              <span className="absolute inset-y-0 start-0 w-1" style={{ background: i.color }} />
              <span className="line-clamp-2 font-semibold leading-snug">{itemName(i, lang)}</span>
              <span className="flex items-end justify-between gap-1">
                <span className="num text-sm text-muted">{money(i.price)}</span>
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
            </button>
          ))}
        </div>
      </div>

      {/* Cart side: a strip of receipt paper */}
      <aside data-tour="cart" className="flex w-[372px] shrink-0 flex-col bg-white shadow-[-1px_0_0_var(--color-line)] rtl:shadow-[1px_0_0_var(--color-line)]">
        <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-2">
          <button data-tour="customer" onClick={() => { play("tap"); setPickCustomer(true); }} className="flex min-w-0 items-center gap-2 rounded-full py-1 ps-1 pe-3 text-start transition-colors hover:bg-surface">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface text-muted"><Icon name="customers" className="size-4" /></span>
            <span className="min-w-0 truncate font-semibold">
              {cart.customer ? cart.customer.name : <span className="text-muted">{t("checkout.addCustomer")}</span>}
              {cart.customer && cart.customer.balance !== 0 && <span className="num ms-2 text-sm font-normal text-rose-700">{money(cart.customer.balance)}</span>}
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
                  ref={idx === cart.lines.length - 1 ? cartEnd : undefined}
                  className={cx("group mx-2 rounded-xl px-2 py-2", needs && "bg-amber-50", flashKey === l.key && "animate-flash")}
                  onAnimationEnd={() => setFlashKey(null)}
                >
                  <div className="flex items-start gap-2">
                    <button data-tour={idx === 0 ? "line-edit" : undefined} className="min-w-0 flex-1 text-start" onClick={() => { play("tap"); setEditing(l); }}>
                      <div className="truncate font-semibold">{lang === "ar" ? l.name_ar : l.name_fr}</div>
                      <div className="num text-xs text-muted">
                        {money(l.unitPrice)}{l.unitPrice !== l.listPrice && " *"}{l.discount > 0 && ` − ${money(l.discount)}`}
                      </div>
                      {servicesOn && (
                        <div className={cx("text-xs", worker ? "text-brand-700" : "font-semibold text-amber-700")}>
                          {worker ? worker.name : t("checkout.staffRequired")}
                        </div>
                      )}
                    </button>
                    <div className="flex flex-col items-end gap-1">
                      <span className="num font-bold">{money(l.qty * l.unitPrice - l.discount)}</span>
                      <div data-tour={idx === 0 ? "line-qty" : undefined} className="flex items-center rounded-full bg-surface" dir="ltr">
                        <button aria-label="−" className="grid size-7 place-items-center rounded-full text-lg leading-none hover:bg-line" onClick={() => bumpQty(l, -1)}>−</button>
                        <span className="num w-6 text-center text-sm font-bold">{l.qty}</span>
                        <button aria-label="+" className="grid size-7 place-items-center rounded-full text-lg leading-none hover:bg-line" onClick={() => bumpQty(l, 1)}>+</button>
                      </div>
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
          {(cart.discount > 0 || totals.rounding !== 0) && (
            <div className="flex justify-between text-sm text-muted"><span>{t("checkout.subtotal")}</span><span className="num">{money(totals.subtotal)}</span></div>
          )}
          {cart.discount > 0 && (
            <div className="flex justify-between text-sm text-muted"><span>{t("checkout.discount")}</span><span className="num">−{money(cart.discount)}</span></div>
          )}
          {totals.rounding !== 0 && (
            <div className="flex justify-between text-sm text-muted"><span>{t("checkout.rounding")}</span><span className="num">{money(totals.rounding)}</span></div>
          )}
          <div className="flex items-baseline justify-between pb-1">
            <span className="font-semibold text-muted">{t("checkout.total")}</span>
            <span key={totals.total} className="num animate-pop text-[34px] leading-tight font-bold tracking-tight">{money(totals.total)}</span>
          </div>
          <div className="grid grid-cols-[auto_auto_1fr] gap-2 whitespace-nowrap">
            <Button data-tour="hold" size="sm" disabled={!cart.lines.length} onClick={hold} kbd="F8">{t("checkout.hold")}</Button>
            <Button data-tour="cart-discount" size="sm" disabled={!canDiscount || !cart.lines.length} onClick={() => setDiscounting(true)} kbd="F4">{t("checkout.discount")}</Button>
            <Button size="sm" variant="ghost" className="text-rose-700" disabled={!cart.lines.length} onClick={() => { play("remove"); setCart(EMPTY); }}>{t("checkout.clear")}</Button>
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
                lines: cart.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPrice: l.unitPrice !== l.listPrice ? l.unitPrice : undefined, discount: l.discount || undefined, staffId: l.staffId })),
                discount: cart.discount || undefined,
                customerId: cart.customer?.id ?? null,
                payments,
              });
              const change = payments.reduce((s, p) => s + (p.tendered !== undefined ? p.tendered - p.amount : 0), 0);
              play("success");
              setCart(EMPTY);
              setPaying(false);
              setLastSale({ ...res, change });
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
      {showHeld && (
        <HeldList
          onClose={() => setShowHeld(false)}
          onRecall={async (id) => {
            const held = await recallCart<Cart>(ctx(), id);
            if (held) {
              if (cart.lines.length) await holdCart(ctx(), cart.customer?.name ?? fmtTime(new Date().toISOString()), cart, actor().id);
              setCart(held.payload);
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
function SaleDone({ sale }: { sale: { id: string; number: string; change: number } }) {
  const { t } = useTranslation();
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
      <Button size="sm" variant="ghost" className="mt-3" onClick={() => printSale(sale.id, { reprint: true })}>{t("common.reprint")}</Button>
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
  const max = line.qty * (price ?? 0);
  return (
    <Modal
      title={i18n.language === "ar" ? line.name_ar : line.name_fr}
      onClose={onClose}
      footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" onClick={() => onSave({ unitPrice: price ?? line.listPrice, discount: Math.min(discount ?? 0, max), staffId })}>{t("common.save")}</Button></>}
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
        <div className="grid grid-cols-2 gap-3">
          <div data-tour="line-price"><Field label={t("checkout.priceOverride")}><MoneyInput value={price} onChange={setPrice} className={!canOverride ? "bg-surface" : ""} /></Field></div>
          <div data-tour="line-discount"><Field label={t("checkout.lineDiscount")}><MoneyInput value={discount} onChange={setDiscount} /></Field></div>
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
  const submit = () => addPayment(method === "cash" ? (given ?? remaining) : (given ?? remaining));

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

/** Registers shortcuts from inside a Modal, so they live on that Modal's layer. */
function Keys({ bindings }: { bindings: Parameters<typeof useHotkeys>[0] }) {
  useHotkeys(bindings);
  return null;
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
              if (await attempt(async () => { id = await saveCustomer(ctx(), actor(), { name, phone }); })) onPick({ id, name, balance: 0, credit_limit: null });
            }}>{t("common.save")}</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex gap-2">
            <div className="flex-1" data-tour="customer-search"><Input autoFocus placeholder={t("common.search")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <Button data-tour="customer-new" variant="primary" onClick={() => { setCreating(true); setName(/\d/.test(q) ? "" : q); setPhone(/\d/.test(q) ? q : ""); }}>+ {t("customers.new")}</Button>
          </div>
          <ul className="max-h-80 divide-y divide-line overflow-y-auto rounded-xl ring-1 ring-line">
            {list?.map((c) => (
              <li key={c.id}>
                <button className="flex w-full justify-between px-3 py-2 text-start hover:bg-surface" onClick={() => { play("tap"); onPick(c); }}>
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
          {[5, 10, 15, 20].map((p) => <Button key={p} onClick={() => pct(p)}>{p}%</Button>)}
        </div>
      </div>
    </Modal>
  );
}
