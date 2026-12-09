import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { itemName, listCategories, listItems, type Item } from "../../core/catalog";
import { listCustomers, saveCustomer, type Customer } from "../../core/customers";
import { holdCart, listHeldCarts, recallCart } from "../../core/held";
import { quickCashOptions } from "../../core/money";
import { PRESETS } from "../../core/presets";
import { computeTotals, createSale, type PaymentInput, type PaymentMethod } from "../../core/sales";
import { listStaff, type Staff } from "../../core/staff";
import { SERVICES_KEY } from "../../modules/services";
import { attempt, Button, cx, errorText, Field, Input, Modal, MoneyInput, useLoad, useMoney, fmtTime } from "../components/kit";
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
function usePersistentCart(): [Cart, (c: Cart | ((c: Cart) => Cart)) => void] {
  const [cart, setCart] = useState<Cart>(() => {
    try {
      return { ...EMPTY, ...(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") ?? {}) };
    } catch {
      return EMPTY;
    }
  });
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
  const canDiscount = useCan("sale.discount");
  const canOverride = useCan("sale.price_override");

  const [categories] = useLoad(() => listCategories(ctx()), []);
  const [items] = useLoad(() => listItems(ctx()), []);
  const [staff] = useLoad(() => listStaff(ctx()), []);
  const [cat, setCat] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [cart, setCart] = usePersistentCart();
  const [currentStaff, setCurrentStaff] = useState<string | null>(null);
  const [editing, setEditing] = useState<CartLine | null>(null);
  const [paying, setPaying] = useState(false);
  const [pickCustomer, setPickCustomer] = useState(false);
  const [showHeld, setShowHeld] = useState(false);
  const [lastSale, setLastSale] = useState<{ id: string; number: string; change: number } | null>(null);

  const workers = staff ?? [];
  const [discounting, setDiscounting] = useState(false);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (items ?? []).filter((i) =>
      q ? i.name_ar.includes(q) || i.name_fr.toLowerCase().includes(q) || i.barcode === q : !cat || i.category_id === cat,
    );
  }, [items, cat, search]);

  const totals = computeTotals(cart.lines, cart.discount, shop.rounding_step);

  const add = (item: Item) => {
    setLastSale(null);
    setCart((c) => {
      const staffId = item.kind === "service" || servicesOn ? currentStaff : null;
      const same = c.lines.find((l) => l.itemId === item.id && l.staffId === staffId && l.unitPrice === item.price && !l.discount);
      if (same) return { ...c, lines: c.lines.map((l) => (l === same ? { ...l, qty: l.qty + 1 } : l)) };
      return {
        ...c,
        lines: [...c.lines, { key: crypto.randomUUID(), itemId: item.id, name_ar: item.name_ar, name_fr: item.name_fr, kind: item.kind, listPrice: item.price, unitPrice: item.price, qty: 1, discount: 0, staffId }],
      };
    });
  };

  useScanner((code) => {
    const item = items?.find((i) => i.barcode === code);
    if (item) add(item);
    else usePos.getState().toast("error", `${t("errors.item_unavailable")}: ${code}`);
  });

  const setLine = (key: string, patch: Partial<CartLine>) =>
    setCart((c) => ({ ...c, lines: c.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }));
  const removeLine = (key: string) => setCart((c) => ({ ...c, lines: c.lines.filter((l) => l.key !== key) }));

  const missingStaff = servicesOn && cart.lines.some((l) => l.kind === "service" && !l.staffId);

  if (!shift) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
        <div className="text-6xl">💵</div>
        <h2 className="text-2xl font-bold">{t("checkout.noShift")}</h2>
        <p className="text-slate-600">{t("checkout.openShiftFirst")}</p>
        <Button variant="primary" size="lg" onClick={() => usePos.getState().go("shift")}>{t("shift.open")}</Button>
      </div>
    );
  }

  return (
    <div className="flex h-full">
      {/* Catalog side */}
      <div className="flex min-w-0 flex-1 flex-col">
        {servicesOn && (
          <div className="flex gap-2 overflow-x-auto border-b bg-white p-2">
            <span className="self-center whitespace-nowrap px-1 text-sm font-semibold text-slate-500">
              {t("checkout.pickStaff", { staff: t(`words.staff.${vocab.staff}`) })}
            </span>
            {workers.map((s) => (
              <button
                key={s.id}
                onClick={() => {
                  setCurrentStaff(s.id);
                  // Tag any service line still without a barber.
                  setCart((c) => ({ ...c, lines: c.lines.map((l) => (l.kind === "service" && !l.staffId ? { ...l, staffId: s.id } : l)) }));
                }}
                className={cx("flex items-center gap-2 whitespace-nowrap rounded-full border-2 px-4 py-2 font-bold", currentStaff === s.id ? "border-brand-600 bg-brand-600 text-white" : "border-slate-200 bg-white")}
              >
                <span className="size-3 rounded-full" style={{ background: s.color }} />
                {s.name}
              </button>
            ))}
          </div>
        )}
        <div className="flex gap-2 overflow-x-auto border-b bg-white px-2 py-2">
          <Input className="w-48 shrink-0" placeholder={t("common.search")} value={search} onChange={(e) => setSearch(e.target.value)} />
          <button onClick={() => { setCat(null); setSearch(""); }} className={cx("whitespace-nowrap rounded-lg px-4 font-semibold", !cat ? "bg-slate-800 text-white" : "bg-slate-100")}>{t("common.all")}</button>
          {categories?.map((c) => (
            <button key={c.id} onClick={() => { setCat(c.id); setSearch(""); }} className={cx("whitespace-nowrap rounded-lg px-4 font-semibold", cat === c.id ? "text-white" : "bg-slate-100")} style={cat === c.id ? { background: c.color } : undefined}>
              {lang === "ar" ? c.name_ar : c.name_fr}
            </button>
          ))}
        </div>
        <div className="grid flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-2 overflow-y-auto p-3">
          {visible.map((i) => (
            <button key={i.id} onClick={() => add(i)} className="flex h-24 flex-col justify-between rounded-xl border-b-4 bg-white p-3 text-start shadow-sm hover:shadow active:translate-y-px" style={{ borderColor: i.color }}>
              <span className="line-clamp-2 font-bold leading-tight">{itemName(i, lang)}</span>
              <span className="num text-sm font-semibold text-slate-600">{money(i.price)}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Cart side */}
      <aside className="flex w-[380px] shrink-0 flex-col border-s bg-white">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <button onClick={() => setPickCustomer(true)} className="truncate rounded-lg px-2 py-1 text-start font-semibold text-brand-700 hover:bg-brand-50">
            👤 {cart.customer ? `${cart.customer.name} · ${money(cart.customer.balance)}` : t("checkout.addCustomer")}
          </button>
          <div className="flex gap-1">
            <Button size="sm" variant="ghost" onClick={() => setShowHeld(true)}>⏸ {t("checkout.held")}</Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {lastSale && !cart.lines.length && (
            <div className="m-3 rounded-xl bg-emerald-50 p-4 text-center">
              <div className="font-bold text-emerald-800">✓ {t("checkout.done")} · {lastSale.number}</div>
              {lastSale.change > 0 && (
                <div className="mt-2">
                  <div className="text-sm text-emerald-700">{t("checkout.change")}</div>
                  <div className="num text-4xl font-bold text-emerald-800">{money(lastSale.change)}</div>
                </div>
              )}
              <Button size="sm" className="mt-3" onClick={() => printSale(lastSale.id, { reprint: true })}>🖨 {t("common.reprint")}</Button>
            </div>
          )}
          {!cart.lines.length && !lastSale && (
            <p className="p-8 text-center text-slate-400">{t("checkout.empty", { item: t(`words.item.${vocab.item}`).toLowerCase() })}</p>
          )}
          <ul className="divide-y">
            {cart.lines.map((l) => {
              const worker = staff?.find((s) => s.id === l.staffId);
              return (
                <li key={l.key} className={cx("px-3 py-2", servicesOn && l.kind === "service" && !l.staffId && "bg-amber-50")}>
                  <div className="flex items-start justify-between gap-2">
                    <button className="min-w-0 flex-1 text-start" onClick={() => setEditing(l)}>
                      <div className="truncate font-semibold">{lang === "ar" ? l.name_ar : l.name_fr}</div>
                      <div className="num text-xs text-slate-500">
                        {l.qty} × {money(l.unitPrice)}
                        {l.unitPrice !== l.listPrice && " *"}
                        {l.discount > 0 && ` − ${money(l.discount)}`}
                      </div>
                      {servicesOn && (
                        <div className={cx("text-xs font-semibold", worker ? "text-brand-700" : "text-amber-700")}>
                          {worker ? `✂ ${worker.name}` : t("checkout.staffRequired")}
                        </div>
                      )}
                    </button>
                    <div className="num font-bold">{money(l.qty * l.unitPrice - l.discount)}</div>
                  </div>
                  <div className="mt-1 flex items-center gap-1" dir="ltr">
                    <Button size="sm" onClick={() => (l.qty > 1 ? setLine(l.key, { qty: l.qty - 1, discount: Math.min(l.discount, (l.qty - 1) * l.unitPrice) }) : removeLine(l.key))}>−</Button>
                    <span className="num w-8 text-center font-bold">{l.qty}</span>
                    <Button size="sm" onClick={() => setLine(l.key, { qty: l.qty + 1 })}>+</Button>
                    <Button size="sm" variant="ghost" className="ms-auto text-rose-600" onClick={() => removeLine(l.key)}>✕</Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="space-y-1 border-t p-3">
          {(cart.discount > 0 || totals.rounding !== 0) && (
            <div className="flex justify-between text-sm text-slate-600"><span>{t("checkout.subtotal")}</span><span className="num">{money(totals.subtotal)}</span></div>
          )}
          {cart.discount > 0 && (
            <div className="flex justify-between text-sm text-slate-600"><span>{t("checkout.discount")}</span><span className="num">−{money(cart.discount)}</span></div>
          )}
          {totals.rounding !== 0 && (
            <div className="flex justify-between text-sm text-slate-600"><span>{t("checkout.rounding")}</span><span className="num">{money(totals.rounding)}</span></div>
          )}
          <div className="flex items-end justify-between">
            <span className="text-lg font-bold">{t("checkout.total")}</span>
            <span className="num text-3xl font-bold">{money(totals.total)}</span>
          </div>
          <div className="grid grid-cols-3 gap-2 pt-1">
            <Button disabled={!cart.lines.length} onClick={async () => {
              const label = cart.customer?.name ?? `${fmtTime(new Date().toISOString())} · ${money(totals.total)}`;
              if (await attempt(() => holdCart(ctx(), label, cart, actor().id))) setCart(EMPTY);
            }}>⏸ {t("checkout.hold")}</Button>
            <Button disabled={!canDiscount || !cart.lines.length} onClick={() => setDiscounting(true)}>％ {t("checkout.discount")}</Button>
            <Button variant="ghost" className="text-rose-600" disabled={!cart.lines.length} onClick={() => setCart(EMPTY)}>{t("checkout.clear")}</Button>
          </div>
          <Button variant="success" size="xl" className="mt-1 w-full" disabled={!cart.lines.length || missingStaff} onClick={() => setPaying(true)}>
            {t("checkout.pay")} · <span className="num">{money(totals.total)}</span>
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
              setCart(EMPTY);
              setPaying(false);
              setLastSale({ ...res, change });
              const hasCash = payments.some((p) => p.method === "cash");
              const printer = usePos.getState().printer;
              if (printer.autoPrint) void printSale(res.id, { openDrawer: hasCash });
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
                <button key={s.id} onClick={() => setStaffId(s.id)} className={cx("rounded-full border-2 px-3 py-1 font-semibold", staffId === s.id ? "border-brand-600 bg-brand-600 text-white" : "border-slate-200")}>{s.name}</button>
              ))}
            </div>
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("checkout.priceOverride")}><MoneyInput value={price} onChange={setPrice} className={!canOverride ? "bg-slate-100" : ""} /></Field>
          <Field label={t("checkout.lineDiscount")}><MoneyInput value={discount} onChange={setDiscount} /></Field>
        </div>
        {(!canOverride || !canDiscount) && <p className="text-xs text-slate-500">{t("errors.forbidden")}: {[!canOverride && t("checkout.priceOverride"), !canDiscount && t("checkout.discount")].filter(Boolean).join(", ")}</p>}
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

  const finish = async (list: PaymentInput[]) => {
    setBusy(true);
    const ok = await onPaid(list);
    if (!ok) setBusy(false);
  };

  /** Adds a payment for the given amount; cash may exceed the remaining amount (change). */
  const addPayment = (amount: number) => {
    if (amount <= 0) return;
    let p: PaymentInput;
    if (method === "cash") {
      const applied = Math.min(amount, remaining);
      p = { method, amount: applied, tendered: amount };
    } else {
      p = { method, amount: Math.min(amount, remaining), reference: reference || undefined };
    }
    const list = [...payments, p];
    setGiven(null);
    setReference("");
    if (list.reduce((s, x) => s + x.amount, 0) === total) void finish(list);
    else setPayments(list);
  };

  const methods: PaymentMethod[] = ["cash", "transfer", ...(canCredit ? (["credit"] as const) : [])];
  const creditBlocked = method === "credit" && !customer;
  const change = method === "cash" && given !== null && given > remaining ? given - remaining : 0;

  return (
    <Modal title={t("checkout.payTitle")} onClose={onClose} wide>
      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-4">
          <div className="rounded-xl bg-slate-900 p-4 text-white">
            <div className="text-sm text-slate-300">{payments.length ? t("checkout.remaining") : t("checkout.due")}</div>
            <div className="num text-5xl font-bold">{money(remaining)}</div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {methods.map((m) => (
              <button key={m} onClick={() => setMethod(m)} className={cx("rounded-xl border-2 p-3 font-bold", method === m ? "border-brand-600 bg-brand-50 text-brand-800" : "border-slate-200")}>
                {t(`checkout.${m}`)}
              </button>
            ))}
          </div>
          {payments.length > 0 && (
            <ul className="divide-y rounded-xl border">
              {payments.map((p, i) => (
                <li key={i} className="flex justify-between px-3 py-2">
                  <span>{t(`checkout.${p.method}`)}</span>
                  <span className="num font-semibold">{money(p.amount)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-slate-500">{t("checkout.splitHint")}</p>
        </div>

        <div className="space-y-3">
          {method === "cash" && (
            <>
              <div className="grid grid-cols-3 gap-2">
                {quick.map((v) => (
                  <Button key={v} size="xl" variant={v === remaining ? "primary" : "secondary"} disabled={busy} onClick={() => addPayment(v)}>
                    <span className="num">{v === remaining ? t("checkout.exact") : money(v)}</span>
                  </Button>
                ))}
              </div>
              <Field label={t("checkout.given")}>
                <MoneyInput autoFocus value={given} onChange={setGiven} className="h-14 text-2xl" />
              </Field>
              {change > 0 && (
                <div className="rounded-xl bg-emerald-50 p-3 text-center">
                  <div className="text-sm text-emerald-700">{t("checkout.change")}</div>
                  <div className="num text-4xl font-bold text-emerald-800">{money(change)}</div>
                </div>
              )}
              <Button variant="success" size="xl" className="w-full" disabled={busy || given === null || given <= 0} onClick={() => addPayment(given ?? 0)}>
                {t("checkout.confirmPay")}
              </Button>
            </>
          )}
          {method === "transfer" && (
            <>
              <Field label={t("checkout.reference")}><Input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
              <Field label={t("common.amount")}><MoneyInput value={given ?? remaining} onChange={setGiven} className="h-14 text-2xl" /></Field>
              <Button variant="success" size="xl" className="w-full" disabled={busy} onClick={() => addPayment(given ?? remaining)}>{t("checkout.confirmPay")}</Button>
            </>
          )}
          {method === "credit" && (
            <>
              {creditBlocked ? (
                <p className="rounded-xl bg-amber-50 p-4 font-semibold text-amber-800">{t("checkout.needCustomer")}</p>
              ) : (
                <div className="rounded-xl bg-slate-50 p-3 text-sm">
                  <div className="font-bold">{customer!.name}</div>
                  <div>{t("checkout.balance")}: <span className="num">{money(customer!.balance)}</span></div>
                  {customer!.credit_limit !== null && <div>{t("checkout.creditLimit")}: <span className="num">{money(customer!.credit_limit)}</span></div>}
                </div>
              )}
              <Field label={t("common.amount")}><MoneyInput value={given ?? remaining} onChange={setGiven} className="h-14 text-2xl" /></Field>
              <Button variant="success" size="xl" className="w-full" disabled={busy || creditBlocked} onClick={() => addPayment(given ?? remaining)}>{t("checkout.confirmPay")}</Button>
            </>
          )}
          {total === 0 && <Button variant="success" size="xl" className="w-full" disabled={busy} onClick={() => finish([])}>{t("checkout.confirmPay")}</Button>}
        </div>
      </div>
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
              if (await attempt(async () => { id = await saveCustomer(ctx(), actor(), { name, phone }); })) onPick({ id, name, balance: 0, credit_limit: null });
            }}>{t("common.save")}</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex gap-2">
            <Input autoFocus placeholder={t("common.search")} value={q} onChange={(e) => setQ(e.target.value)} />
            <Button variant="primary" onClick={() => { setCreating(true); setName(/\d/.test(q) ? "" : q); setPhone(/\d/.test(q) ? q : ""); }}>+ {t("customers.new")}</Button>
          </div>
          <ul className="max-h-80 divide-y overflow-y-auto rounded-xl border">
            {list?.map((c) => (
              <li key={c.id}>
                <button className="flex w-full justify-between px-3 py-2 text-start hover:bg-slate-50" onClick={() => onPick(c)}>
                  <span><b>{c.name}</b> <span className="num text-sm text-slate-500">{c.phone}</span></span>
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
      {!held?.length && <p className="text-center text-slate-500">{t("common.none")}</p>}
      <ul className="divide-y">
        {held?.map((h) => (
          <li key={h.id} className="flex items-center justify-between py-2">
            <span><b>{h.label}</b> <span className="text-sm text-slate-500">· {h.payload.lines.length} · {fmtTime(h.created_at)}</span></span>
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
        <div className="text-sm text-slate-600">{t("checkout.subtotal")}: <span className="num font-semibold">{money(subtotal)}</span></div>
        <MoneyInput autoFocus value={amount} onChange={setAmount} className="h-14 text-2xl" />
        <div className="grid grid-cols-4 gap-2">
          {[5, 10, 15, 20].map((p) => <Button key={p} onClick={() => pct(p)}>{p}%</Button>)}
        </div>
      </div>
    </Modal>
  );
}
