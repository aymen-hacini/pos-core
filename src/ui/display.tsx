/**
 * Customer screen: a second monitor (or a tablet-size screen) turned to the
 * customer. It shows the cart as it fills, the total in big digits, the
 * offers applied, the change after payment and the loyalty points; between
 * customers it plays the shop's pictures and messages and the offers running.
 *
 * The till's window and the customer window are two pages of the same app:
 * the till broadcasts its state on a BroadcastChannel, the customer page only
 * draws it. The customer page never opens the database.
 */
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { isTauri } from "../adapters/tauri-db";
import { formatDzd } from "../core/money";
import type { SaleAdjustment } from "../core/modules";
import type { SaleTotals } from "../core/sales";
import { lineNames } from "../core/sales";
import { i18n } from "../i18n";
import type { Cart } from "./carts";

const CHANNEL = "pos-display";

export interface DisplayState {
  shop: { name: string; phone: string };
  lang: "ar" | "fr";
  numerals: "latin" | "arabic";
  lines: { name: string; qty: number; amount: number; detail?: string }[];
  adjustments: { label: string; amount: number }[];
  total: number;
  customer: { name: string; points: number | null } | null;
  lastSale: { total: number; change: number; points: number } | null;
}

export interface DisplayExtras {
  slides: { image: string | null; text: string }[];
  offers: string[];
  seconds: number;
}

let channel: BroadcastChannel | null = null;
let last: DisplayState | null = null;
let extras: DisplayExtras = { slides: [], offers: [], seconds: 8 };

function ch(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  if (!channel) {
    channel = new BroadcastChannel(CHANNEL);
    // A customer screen that just opened asks for the current state.
    channel.onmessage = (e) => {
      if (e.data?.type === "hello") {
        if (last) channel!.postMessage({ type: "state", state: last });
        channel!.postMessage({ type: "extras", extras });
      }
    };
  }
  return channel;
}

/** Called by the checkout whenever the cart or the total changes. */
export function publishDisplay(input: { cart: Cart; totals: SaleTotals; adjustments: SaleAdjustment[]; lang: "ar" | "fr"; points: number | null; lastSale: DisplayState["lastSale"] }) {
  const { usePos } = storeRef;
  const shop = usePos?.getState().shop;
  if (!shop) return;
  const name = (s: string) => (input.lang === "ar" ? lineNames(s).ar : lineNames(s).fr);
  last = {
    shop: { name: shop.name, phone: shop.phone },
    lang: input.lang,
    numerals: shop.numerals,
    lines: input.cart.lines.map((l) => ({
      name: input.lang === "ar" ? l.name_ar || l.name_fr : l.name_fr || l.name_ar,
      qty: l.qty,
      amount: l.qty * l.unitPrice - l.discount,
      detail: l.options?.length ? l.options.map((o) => (input.lang === "ar" ? o.name_ar || o.name_fr : o.name_fr || o.name_ar)).join(", ") : undefined,
    })),
    adjustments: input.adjustments.map((a) => ({ label: name(a.label), amount: a.amount })),
    total: input.totals.total,
    customer: input.cart.customer ? { name: input.cart.customer.name, points: input.points } : null,
    lastSale: input.lastSale,
  };
  ch()?.postMessage({ type: "state", state: last });
}

/** Pictures, messages and running offers for the idle screen. */
export function publishExtras(next: DisplayExtras) {
  extras = next;
  ch()?.postMessage({ type: "extras", extras });
}

/** The store is passed in at start-up to avoid an import cycle with the customer page. */
const storeRef: { usePos?: typeof import("./store").usePos } = {};
export function connectDisplay(usePos: typeof import("./store").usePos) {
  storeRef.usePos = usePos;
  ch();
}

/** Opens the customer screen (second monitor when there is one). Returns true when it went full screen on a second monitor. */
export async function openDisplay(): Promise<boolean> {
  if (isTauri()) return invoke<boolean>("display_open");
  window.open(`${location.pathname}#customer`, "pos-display", "popup,width=1024,height=600");
  return false;
}

export async function closeDisplay(): Promise<void> {
  if (isTauri()) await invoke("display_close");
}

export const isDisplayPage = () => (window as unknown as { __POS_DISPLAY__?: boolean }).__POS_DISPLAY__ === true || location.hash === "#customer";

// ---- The customer page --------------------------------------------------------------

export function CustomerDisplay() {
  const [s, setS] = useState<DisplayState | null>(null);
  const [x, setX] = useState<DisplayExtras>({ slides: [], offers: [], seconds: 8 });
  const [slide, setSlide] = useState(0);
  const [thanks, setThanks] = useState(false);

  useEffect(() => {
    const c = new BroadcastChannel(CHANNEL);
    c.onmessage = (e) => {
      if (e.data?.type === "state") setS(e.data.state as DisplayState);
      if (e.data?.type === "extras") setX(e.data.extras as DisplayExtras);
    };
    c.postMessage({ type: "hello" });
    return () => c.close();
  }, []);
  useEffect(() => {
    if (!s) return;
    document.documentElement.lang = s.lang;
    document.documentElement.dir = s.lang === "ar" ? "rtl" : "ltr";
    void i18n.changeLanguage(s.lang);
    document.title = s.shop.name;
  }, [s?.lang, s?.shop.name]);
  const cards = [...x.slides.map((sl) => ({ kind: "slide" as const, ...sl })), ...(x.offers.length ? [{ kind: "offers" as const, image: null, text: "" }] : [])];
  useEffect(() => {
    if (cards.length < 2) return;
    const id = setInterval(() => setSlide((n) => (n + 1) % cards.length), Math.max(3, x.seconds) * 1000);
    return () => clearInterval(id);
  }, [cards.length, x.seconds]);

  const paidKey = s?.lastSale ? `${s.lastSale.total}-${s.lastSale.change}-${s.lastSale.points}` : "";
  useEffect(() => {
    if (!paidKey) return setThanks(false);
    setThanks(true);
    const id = setTimeout(() => setThanks(false), 12_000);
    return () => clearTimeout(id);
  }, [paidKey]);
  const t = (k: string, o?: Record<string, unknown>) => i18n.t(`display.${k}`, { lng: s?.lang ?? "ar", ...o });
  const money = (n: number) => formatDzd(n, s?.numerals ?? "latin", i18n.t("receipt.currency", { lng: s?.lang ?? "ar" }));
  const busy = !!s && s.lines.length > 0;
  const card = cards[slide % Math.max(1, cards.length)];

  return (
    <div className="flex h-full select-none bg-ink text-white">
      {/* Idle side: pictures, messages and offers. Takes the whole screen between customers. */}
      <section className={`relative flex flex-col overflow-hidden transition-[width] duration-500 ${busy ? "w-[38%]" : "w-full"}`}>
        {card?.kind === "slide" && card.image && <img key={slide} src={card.image} alt="" className="absolute inset-0 size-full animate-fade object-cover" />}
        <div className={`relative mt-auto p-10 ${card?.kind === "slide" && card.image ? "bg-gradient-to-t from-black/75 to-transparent" : ""}`}>
          {card?.kind === "offers" ? (
            <div key={slide} className="animate-rise">
              <div className="mb-4 text-lg font-semibold tracking-wide text-brass">{t("offers")}</div>
              <ul className="space-y-3">{x.offers.slice(0, 6).map((o) => <li key={o} className="text-4xl leading-tight font-bold">🏷 {o}</li>)}</ul>
            </div>
          ) : card?.kind === "slide" && card.text ? (
            <p key={slide} className="animate-rise text-5xl leading-tight font-bold whitespace-pre-line">{card.text}</p>
          ) : null}
        </div>
        {!cards.length && (
          <div className="absolute inset-0 grid place-items-center text-center">
            <div><div className="text-6xl font-bold">{s?.shop.name ?? ""}</div><div className="mt-4 text-2xl text-white/60">{t("welcome")}</div></div>
          </div>
        )}
        {cards.length > 0 && <div className="absolute top-6 start-8 text-2xl font-bold drop-shadow">{s?.shop.name}</div>}
      </section>

      {/* Cart side: what is being bought and the total. */}
      {busy && s && (
        <section className="flex min-w-0 flex-1 animate-fade flex-col bg-white text-ink">
          {s.customer && (
            <div className="flex items-center justify-between bg-brass-soft px-8 py-4 text-xl">
              <span className="font-semibold">{t("hello", { name: s.customer.name })}</span>
              {s.customer.points !== null && <span className="font-bold text-brass">★ {s.customer.points} {t("points")}</span>}
            </div>
          )}
          <ul className="flex-1 space-y-1 overflow-hidden px-8 py-6 text-2xl">
            {s.lines.slice(-9).map((l, i) => (
              <li key={i} className="flex items-baseline justify-between gap-4 border-b border-line py-2">
                <span className="min-w-0"><span className="font-semibold">{l.qty > 1 && <span className="num text-muted">{l.qty} × </span>}{l.name}</span>{l.detail && <span className="block truncate text-base text-muted">{l.detail}</span>}</span>
                <span className="num shrink-0 font-bold">{money(l.amount)}</span>
              </li>
            ))}
          </ul>
          <div className="space-y-2 bg-surface px-8 py-6">
            {s.adjustments.map((a, i) => (
              <div key={i} className="flex justify-between text-2xl font-semibold text-emerald-700"><span>🏷 {a.label}</span><span className="num">−{money(a.amount)}</span></div>
            ))}
            <div className="flex items-baseline justify-between">
              <span className="text-3xl font-semibold text-muted">{t("total")}</span>
              <span key={s.total} className="num animate-pop text-8xl font-bold tracking-tight">{money(s.total)}</span>
            </div>
          </div>
        </section>
      )}

      {/* Just paid: thank you, change, points. */}
      {!busy && thanks && s?.lastSale && (
        <div className="absolute inset-0 grid animate-fade place-items-center bg-ink/90 text-center">
          <div>
            <div className="text-6xl font-bold">{t("thanks")}</div>
            {s.lastSale.change > 0 && <div className="mt-8"><div className="text-3xl text-white/70">{t("change")}</div><div className="num text-9xl font-bold text-brass">{money(s.lastSale.change)}</div></div>}
            {s.lastSale.points > 0 && <div className="mt-8 text-4xl font-semibold text-amber-300">★ <span className="num">+{s.lastSale.points}</span> {t("points")}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
