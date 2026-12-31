/**
 * Plain-text receipt for WhatsApp: the same content as the paper ticket,
 * short enough to read on a phone. *bold* is WhatsApp's own markup.
 */
import { isolateNumbers } from "../core/bidi";
import { formatDzd } from "../core/money";
import type { SaleDetail } from "../core/sales";
import { lineNames } from "../core/sales";
import type { Shop } from "../core/shop";

export interface TextWords {
  receipt: string; total: string; discount: string; change: string; balance: string; points: string; pointsEarned: string; thanks: string; currency: string;
}

export function saleText(shop: Pick<Shop, "name" | "phone" | "receipt_footer">, sale: SaleDetail, lang: "ar" | "fr", w: TextWords, extra: { balance?: number; points?: { earned: number; balance: number } } = {}): string {
  const m = (n: number) => formatDzd(n, "latin", w.currency);
  const name = (s: string) => (lang === "ar" ? lineNames(s).ar : lineNames(s).fr);
  const d = new Date(sale.created_at);
  const p = (n: number) => String(n).padStart(2, "0");
  const out = [`*${shop.name}*`, `${w.receipt} ${sale.number} · ${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`, ""];
  for (const l of sale.lines) out.push(`${Math.abs(l.qty) > 1 ? `${Math.abs(l.qty)} × ` : ""}${name(l.name_snapshot)} : ${m(l.line_total)}`);
  out.push("");
  const auto = sale.discounts.reduce((n, x) => n + x.amount, 0);
  for (const x of sale.discounts) out.push(`${name(x.label)} : −${m(x.amount)}`);
  if (sale.discount - auto > 0) out.push(`${w.discount} : −${m(sale.discount - auto)}`);
  out.push(`*${w.total} : ${m(sale.total)}*`);
  const change = sale.payments.reduce((n, x) => n + x.change, 0);
  if (change > 0) out.push(`${w.change} : ${m(change)}`);
  if (extra.points) {
    if (extra.points.earned) out.push(`${w.pointsEarned} : +${extra.points.earned}`);
    out.push(`${w.points} : ${extra.points.balance}`);
  }
  if (extra.balance) out.push(`${w.balance} : ${m(extra.balance)}`);
  out.push("", shop.receipt_footer || w.thanks);
  if (shop.phone) out.push(shop.phone);
  return isolateNumbers(out.join("\n"));
}
