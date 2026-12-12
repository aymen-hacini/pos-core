import { useEffect, useState } from "react";
import type { Customer } from "../core/customers";
import type { TabState } from "../modules/tabs";
import type { PickedOption } from "./options";
import { TOUR_EVENT } from "./tour/Tour";

export interface CartLine {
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
  /** Weighed goods: grams on this line (qty stays 1), the price per kilo, and the price a scale label printed. */
  grams?: number;
  perKg?: number;
  scalePrice?: number;
  /** Options and extras picked for this line; their prices are already in listPrice. */
  options?: PickedOption[];
  /** Serial number / IMEI of the unit (qty stays 1). */
  serial?: string;
  /** Kitchen module: how many of this line's units were already sent to the kitchen. */
  sent?: number;
}

export interface Cart {
  lines: CartLine[];
  discount: number;
  customer: (Pick<Customer, "id" | "name" | "balance" | "credit_limit"> & { phone?: string; points?: number }) | null;
  /** Set when this cart is a table's order (tables module). */
  table?: { id: string; name: string } | null;
  /** Set when this cart charges a repair ticket at pick-up (repairs module). */
  repair?: { id: string; number: number } | null;
  /** Set when this cart was loaded from a quote (quotes module): paying it marks the quote as sold. */
  /** Set when this cart is a pre-order being picked up (preorders module). */
  preorder?: { id: string; number: number } | null;
  /** Kitchen module: today's order number, once something was sent. */
  kitchen?: { number: number } | null;
  quote?: { id: string; number: number; kind: "quote" | "proforma"; clientName: string; clientDetails: string; note: string } | null;
  /** Loyalty points the customer spends on this ticket. */
  redeemPoints?: number;
  /** Coupon codes typed at the till. */
  coupons?: string[];
}

export type Tabs = TabState<Cart>;

export const EMPTY: Cart = { lines: [], discount: 0, customer: null, table: null };
export const EMPTY_TABS: Tabs = { tabs: [EMPTY], active: 0 };

const STORAGE_KEY = "pos.tabs";
/** Before checkout tabs there was one cart under this key. */
const LEGACY_KEY = "pos.cart";

/** The open carts survive a power cut or restart: they are mirrored to localStorage. */
export function readTabs(): Tabs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Tabs;
      if (Array.isArray(s.tabs) && s.tabs.length) {
        return { tabs: s.tabs.map((c) => ({ ...EMPTY, ...c })), active: Math.min(Math.max(0, s.active | 0), s.tabs.length - 1) };
      }
    }
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) return { tabs: [{ ...EMPTY, ...JSON.parse(legacy) }], active: 0 };
  } catch {
    // A damaged entry must not stop the till.
  }
  return EMPTY_TABS;
}

function writeTabs(s: Tabs) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  localStorage.removeItem(LEGACY_KEY);
}

// Lessons put the real carts aside and bring them back afterwards, whichever screen is open.
// Registered once at module load, before any screen's listener, so it sees the real carts first.
const TOUR_STASH = `${STORAGE_KEY}.tour`;
window.addEventListener(TOUR_EVENT, (e) => {
  const kind = (e as CustomEvent<string>).detail;
  if (kind === "start" && localStorage.getItem(TOUR_STASH) === null) {
    localStorage.setItem(TOUR_STASH, JSON.stringify(readTabs()));
    writeTabs(EMPTY_TABS);
  }
  if (kind === "end") {
    const saved = localStorage.getItem(TOUR_STASH);
    if (saved !== null) localStorage.setItem(STORAGE_KEY, saved);
    localStorage.removeItem(TOUR_STASH);
  }
});
// If the app was closed in the middle of a lesson, restore the real carts on next start.
if (localStorage.getItem(TOUR_STASH) !== null) {
  localStorage.setItem(STORAGE_KEY, localStorage.getItem(TOUR_STASH)!);
  localStorage.removeItem(TOUR_STASH);
}
// Carts parked by the phase 2 lesson stash, from before tabs.
if (localStorage.getItem(`${LEGACY_KEY}.tour`) !== null) {
  localStorage.setItem(LEGACY_KEY, localStorage.getItem(`${LEGACY_KEY}.tour`)!);
  localStorage.removeItem(`${LEGACY_KEY}.tour`);
}

export function usePersistentTabs(): [Tabs, (s: Tabs | ((s: Tabs) => Tabs)) => void] {
  const [tabs, setTabs] = useState<Tabs>(readTabs);
  useEffect(() => writeTabs(tabs), [tabs]);
  // A lesson may start or end while this screen is open.
  useEffect(() => {
    const h = (e: Event) => {
      const kind = (e as CustomEvent<string>).detail;
      if (kind === "start") setTabs(EMPTY_TABS);
      if (kind === "end") setTabs(readTabs());
    };
    window.addEventListener(TOUR_EVENT, h);
    return () => window.removeEventListener(TOUR_EVENT, h);
  }, []);
  return [tabs, setTabs];
}

export const cartCount = (c: Cart) => c.lines.reduce((s, l) => s + l.qty, 0);
export const cartSubtotal = (c: Cart) => c.lines.reduce((s, l) => s + l.qty * l.unitPrice - l.discount, 0) - c.discount;

/** A ready cart for services done by one staff member (queue tickets, appointments). */
export function cartFor(items: { id: string; name_ar: string; name_fr: string; kind: "product" | "service"; price: number }[], staffId: string | null, customer: Cart["customer"] = null): Cart {
  return {
    ...EMPTY,
    customer,
    lines: items.map((i) => ({
      key: crypto.randomUUID(), itemId: i.id, name_ar: i.name_ar, name_fr: i.name_fr, kind: i.kind,
      listPrice: i.price, unitPrice: i.price, qty: 1, discount: 0, staffId: i.kind === "service" ? staffId : null,
    })),
  };
}
