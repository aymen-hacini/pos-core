/**
 * A4 quote / pro forma invoice, as a self-contained HTML page printed through
 * the system dialog (which also offers "Save as PDF" and shapes Arabic text).
 */
import { isolateNumbers } from "../core/bidi";
import type { Shop } from "../core/shop";
import { amountInWords, type QuoteDetail } from "../modules/quotes";

export interface QuoteLabels {
  quote: string;
  proforma: string;
  number: string;
  date: string;
  validUntil: string;
  client: string;
  phone: string;
  item: string;
  qty: string;
  unitPrice: string;
  discount: string;
  amount: string;
  subtotal: string;
  cartDiscount: string;
  rounding: string;
  total: string;
  words: string;
  note: string;
  stamp: string;
  nif: string;
  rc: string;
  validity: string;
}

const esc = (s: string) => isolateNumbers(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const day = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split("-"); return `${d}/${m}/${y}`; };
// Numbers with spaced thousands and the currency stay in order inside Arabic text.
const ltr = (s: string) => `<bdi dir="ltr">${esc(s)}</bdi>`;
const nl = (s: string) => esc(s).replace(/\n/g, "<br>");

export function renderQuoteHtml(
  shop: Shop,
  q: QuoteDetail,
  labels: QuoteLabels,
  money: (n: number) => string,
  lang: "ar" | "fr",
  qtyText: (l: QuoteDetail["lines"][number]) => string,
): string {
  const title = q.kind === "proforma" ? labels.proforma : labels.quote;
  const name = (l: { name_fr: string; name_ar: string }) => (lang === "ar" ? l.name_ar || l.name_fr : l.name_fr || l.name_ar);
  const anyDiscount = q.lines.some((l) => l.discount > 0);
  const client = q.client_name || q.customer_name || "";
  const legal = [shop.nif && `${labels.nif} ${shop.nif}`, shop.rc && `${labels.rc} ${shop.rc}`].filter(Boolean).join(" · ");
  const rows = q.lines.map((l, i) => `<tr>
    <td class="n muted">${i + 1}</td>
    <td>${esc(name(l))}</td>
    <td class="n">${ltr(qtyText(l))}</td>
    <td class="n">${ltr(money(l.unit_price))}</td>
    ${anyDiscount ? `<td class="n">${l.discount ? `−${ltr(money(l.discount))}` : ""}</td>` : ""}
    <td class="n b">${ltr(money(l.line_total))}</td>
  </tr>`).join("");
  const sums = [
    q.discount || q.rounding ? `<tr><td>${esc(labels.subtotal)}</td><td class="n">${ltr(money(q.subtotal))}</td></tr>` : "",
    q.discount ? `<tr><td>${esc(labels.cartDiscount)}</td><td class="n">−${ltr(money(q.discount))}</td></tr>` : "",
    q.rounding ? `<tr><td>${esc(labels.rounding)}</td><td class="n">${ltr(money(q.rounding))}</td></tr>` : "",
    `<tr class="grand"><td>${esc(labels.total)}</td><td class="n">${ltr(money(q.total))}</td></tr>`,
  ].join("");
  // The amount in words is written in French: it is the language of commercial paperwork in Algeria.
  const words = `${esc(labels.words)} <b>${esc(amountInWords(q.total))}</b>`;
  return `<!DOCTYPE html>
<html lang="${lang}" dir="${lang === "ar" ? "rtl" : "ltr"}">
<head><meta charset="utf-8"><title>${esc(title)} ${q.number}</title>
<style>
@page { size: A4; margin: 14mm 14mm; }
* { box-sizing: border-box; }
body { font-family: "Cairo", "Segoe UI", Tahoma, Arial, sans-serif; color: #1c2421; font-size: 10.5pt; margin: 0; }
.top { display: flex; justify-content: space-between; gap: 24px; border-bottom: 2px solid #1f6f5c; padding-bottom: 10px; }
.shop h1 { font-size: 17pt; margin: 0 0 2px; }
.shop p, .meta p { margin: 1px 0; color: #4b5753; }
.meta { text-align: end; }
.meta h2 { margin: 0 0 4px; font-size: 18pt; letter-spacing: .5px; color: #1f6f5c; }
.client { margin: 14px 0; border: 1px solid #d6dedb; border-radius: 8px; padding: 8px 12px; width: 55%; }
.client span { display: block; font-size: 8.5pt; color: #5d6964; }
.client b { font-size: 12pt; }
table.lines { width: 100%; border-collapse: collapse; margin-top: 6px; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
.lines th { text-align: start; background: #eff3f1; font-weight: 700; font-size: 9.5pt; }
.lines th, .lines td { padding: 5px 6px; border-bottom: 1px solid #e3e8e6; }
.n, .lines th.n { text-align: end; font-variant-numeric: tabular-nums; white-space: nowrap; }
.b { font-weight: 700; }
.muted { color: #8a9590; }
.foot { display: flex; justify-content: space-between; gap: 24px; margin-top: 12px; break-inside: avoid; }
.sums { border-collapse: collapse; min-width: 240px; margin-inline-start: auto; }
.sums td { padding: 3px 6px; }
.sums .grand td { font-size: 14pt; font-weight: 800; border-top: 2px solid #1c2421; padding-top: 6px; }
.words { margin-top: 14px; font-size: 10pt; }
.note { margin-top: 8px; color: #4b5753; }
.stamp { margin-top: 28px; margin-inline-start: auto; width: 220px; height: 90px; border: 1px dashed #b6c2bd; border-radius: 8px; padding: 6px 10px; color: #8a9590; font-size: 9pt; }
</style></head>
<body>
<div class="top">
  <div class="shop">
    <h1>${esc(shop.name)}</h1>
    ${shop.address ? `<p>${esc(shop.address)}</p>` : ""}
    ${shop.phone ? `<p dir="ltr">${esc(shop.phone)}</p>` : ""}
    ${legal ? `<p>${esc(legal)}</p>` : ""}
  </div>
  <div class="meta">
    <h2>${esc(title)}</h2>
    <p>${esc(labels.number)} <b>${q.number}</b></p>
    <p>${esc(labels.date)} ${ltr(day(q.created_at))}</p>
    ${q.valid_until ? `<p>${esc(labels.validUntil)} ${day(q.valid_until)}</p>` : ""}
  </div>
</div>
${client || q.client_details || q.customer_phone ? `<div class="client"><span>${esc(labels.client)}</span><b>${esc(client)}</b>${q.customer_phone ? `<div dir="ltr">${esc(q.customer_phone)}</div>` : ""}${q.client_details ? `<div>${nl(q.client_details)}</div>` : ""}</div>` : ""}
<table class="lines">
  <thead><tr><th class="n">#</th><th>${esc(labels.item)}</th><th class="n">${esc(labels.qty)}</th><th class="n">${esc(labels.unitPrice)}</th>${anyDiscount ? `<th class="n">${esc(labels.discount)}</th>` : ""}<th class="n">${esc(labels.amount)}</th></tr></thead>
  <tbody>${rows}</tbody>
</table>
<div class="foot"><table class="sums">${sums}</table></div>
<p class="words">${words}</p>
${q.note ? `<p class="note">${esc(labels.note)}: ${nl(q.note)}</p>` : ""}
${q.valid_until ? `<p class="note">${esc(labels.validity.replace("{{date}}", day(q.valid_until)))}</p>` : ""}
<div class="stamp">${esc(labels.stamp)}</div>
</body></html>`;
}
