/**
 * Pre-order slip: the customer's copy (with the shop header) and the copy kept
 * with the order in the lab. Same blocks as receipts.
 */
import type { Preorder } from "../modules/preorders";
import type { Shop } from "../core/shop";
import { dateTime, header, money, type Block, type ReceiptOptions } from "./receipt";

export interface PreorderSlipLabels {
  title: string; copy: string; date: string; customer: string; phone: string; pickup: string; note: string;
  total: string; deposit: string; rest: string; footer: string;
}

export function preorderSlip(shop: Shop, p: Preorder, o: ReceiptOptions, l: PreorderSlipLabels, copy = false): Block[] {
  const name = (x: { name_fr: string; name_ar: string }) => (o.lang === "ar" ? x.name_ar || x.name_fr : x.name_fr || x.name_ar);
  const [y, m, d] = p.pickup_on.split("-");
  const b: Block[] = copy ? [] : header(shop);
  b.push({ type: "text", text: copy ? `${l.copy} · ${l.title}` : l.title, align: "center", size: "l", bold: true });
  b.push({ type: "text", text: `N° ${p.number}`, align: "center", size: "xl", bold: true });
  b.push({ type: "row", left: l.pickup, right: `${d}/${m}/${y}${p.pickup_time ? ` ${p.pickup_time}` : ""}`, bold: true, size: "l" });
  b.push({ type: "row", left: l.date, right: dateTime(p.created_at, o), size: "s" });
  b.push({ type: "divider", style: "dashed" });
  b.push({ type: "row", left: l.customer, right: p.customer_name });
  if (p.customer_phone) b.push({ type: "row", left: l.phone, right: p.customer_phone });
  b.push({ type: "divider", style: "dashed" });
  for (const line of p.lines) {
    b.push(copy
      ? { type: "text", text: `${line.qty} × ${name(line)}`, size: "l", bold: true }
      : { type: "row", left: `${line.qty} × ${name(line)}`, right: money(line.line_total, o) });
  }
  if (p.note) b.push({ type: "text", text: `${l.note}: ${p.note}`, bold: true });
  if (!copy) {
    b.push({ type: "divider" });
    b.push({ type: "row", left: l.total, right: money(p.total, o), bold: true });
    if (p.deposit > 0) {
      b.push({ type: "row", left: l.deposit, right: money(p.deposit, o) });
      b.push({ type: "row", left: l.rest, right: money(p.total - p.deposit, o), bold: true, size: "l" });
    }
    b.push({ type: "space", px: 8 });
    b.push({ type: "text", text: l.footer, align: "center", size: "s" });
  }
  return b;
}

export interface ProductionLabels { title: string; orders: string }

/** What to make for a day, printed for the lab. */
export function productionSheet(day: string, rows: { name_fr: string; name_ar: string; qty: number; orders: number }[], o: ReceiptOptions, l: ProductionLabels): Block[] {
  const [y, m, d] = day.split("-");
  const b: Block[] = [
    { type: "text", text: l.title, align: "center", size: "l", bold: true },
    { type: "text", text: `${d}/${m}/${y}`, align: "center", size: "l" },
    { type: "divider" },
  ];
  for (const r of rows) b.push({ type: "row", left: o.lang === "ar" ? r.name_ar || r.name_fr : r.name_fr || r.name_ar, right: `× ${r.qty}`, bold: true, size: "l" });
  b.push({ type: "space", px: 12 });
  return b;
}
