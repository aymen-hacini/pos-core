/**
 * Receipt layouts as a list of simple blocks. Pure functions: no DOM, so they
 * are unit-tested. src/printing/render.ts draws the blocks on a canvas
 * (the browser shapes Arabic correctly) before they become ESC/POS raster.
 */
import { formatDzd } from "../core/money";
import { optionName } from "../core/options";
import { formatWeight } from "../core/weight";
import type { ZReport } from "../core/reports";
import type { SaleDetail } from "../core/sales";
import { lineNames } from "../core/sales";
import type { Shop } from "../core/shop";
import type { StaffEarnings } from "../modules/services";

export type Align = "start" | "center" | "end";
export type Block =
  | { type: "text"; text: string; align?: Align; size?: "s" | "m" | "l" | "xl"; bold?: boolean }
  | { type: "row"; left: string; right: string; bold?: boolean; size?: "s" | "m" | "l" }
  | { type: "divider"; style?: "solid" | "dashed" }
  | { type: "space"; px: number };

export interface ReceiptLabels {
  receipt: string;
  refund: string;
  voided: string;
  reprint: string;
  number: string;
  date: string;
  cashier: string;
  customer: string;
  staff: string;
  serial: string;
  warranty: string;
  subtotal: string;
  discount: string;
  rounding: string;
  total: string;
  cash: string;
  transfer: string;
  credit: string;
  tendered: string;
  change: string;
  balance: string;
  thanks: string;
  currency: string;
  // Z-report
  zReport: string;
  shift: string;
  openedAt: string;
  closedAt: string;
  openedBy: string;
  closedBy: string;
  sales: string;
  refunds: string;
  voids: string;
  net: string;
  payments: string;
  creditGiven: string;
  repayments: string;
  openingFloat: string;
  cashSales: string;
  cashRefunds: string;
  cashIn: string;
  cashOut: string;
  expectedCash: string;
  countedCash: string;
  difference: string;
  byStaff: string;
  commission: string;
  byCategory: string;
  testPage: string;
  points: string;
  pointsEarned: string;
}

export interface ReceiptOptions {
  lang: "ar" | "fr";
  bilingual: boolean;
  numerals: "latin" | "arabic";
  labels: ReceiptLabels;
  /** Second-language labels for bilingual receipts. */
  altLabels?: ReceiptLabels;
  locale?: string;
}

export function money(n: number, o: ReceiptOptions): string {
  return formatDzd(n, o.numerals, o.labels.currency);
}

function label(o: ReceiptOptions, key: keyof ReceiptLabels): string {
  return o.bilingual && o.altLabels ? `${o.labels[key]} / ${o.altLabels[key]}` : o.labels[key];
}

export function dateTime(iso: string, o: ReceiptOptions): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  const s = `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  return o.numerals === "arabic" ? s.replace(/[0-9]/g, (c) => "٠١٢٣٤٥٦٧٨٩"[Number(c)]!) : s;
}

export function header(shop: Shop): Block[] {
  const b: Block[] = [{ type: "text", text: shop.name, align: "center", size: "xl", bold: true }];
  if (shop.address) b.push({ type: "text", text: shop.address, align: "center", size: "s" });
  if (shop.phone) b.push({ type: "text", text: shop.phone, align: "center", size: "s" });
  const legal = [shop.nif && `NIF ${shop.nif}`, shop.rc && `RC ${shop.rc}`].filter(Boolean).join("  ");
  if (legal) b.push({ type: "text", text: legal, align: "center", size: "s" });
  b.push({ type: "divider" });
  return b;
}

export function saleReceipt(
  shop: Shop,
  sale: SaleDetail,
  o: ReceiptOptions,
  extra: { customerBalance?: number; reprint?: boolean; points?: { earned: number; balance: number } } = {},
): Block[] {
  const b: Block[] = header(shop);
  const title = sale.kind === "refund" ? label(o, "refund") : label(o, "receipt");
  b.push({ type: "text", text: title, align: "center", size: "l", bold: true });
  if (sale.status === "voided") b.push({ type: "text", text: `*** ${label(o, "voided")} ***`, align: "center", size: "l", bold: true });
  if (extra.reprint) b.push({ type: "text", text: `(${label(o, "reprint")})`, align: "center", size: "s" });
  b.push({ type: "row", left: label(o, "number"), right: sale.number, size: "s" });
  b.push({ type: "row", left: label(o, "date"), right: dateTime(sale.created_at, o), size: "s" });
  b.push({ type: "row", left: label(o, "cashier"), right: sale.cashier_name, size: "s" });
  if (sale.customer_name) b.push({ type: "row", left: label(o, "customer"), right: sale.customer_name, size: "s" });
  b.push({ type: "divider", style: "dashed" });

  for (const l of sale.lines) {
    const names = lineNames(l.name_snapshot);
    const main = o.lang === "ar" ? names.ar : names.fr;
    const qty = Math.abs(l.qty);
    b.push({ type: "row", left: qty > 1 ? `${main} ×${qty}` : main, right: money(l.line_total, o), bold: true });
    if (o.bilingual && names.ar !== names.fr) b.push({ type: "text", text: o.lang === "ar" ? names.fr : names.ar, size: "s" });
    for (const opt of l.options ?? []) {
      const name = optionName(opt.name, o.lang);
      b.push(opt.price ? { type: "row", left: `  + ${name}`, right: money(opt.price, o), size: "s" } : { type: "text", text: `  + ${name}`, size: "s" });
    }
    for (const sn of l.serials ?? []) {
      b.push({ type: "text", text: `${o.labels.serial}: ${sn.serial}`, size: "s" });
      if (sn.warranty_until) {
        const [y, m, d] = sn.warranty_until.split("-");
        b.push({ type: "text", text: `${label(o, "warranty")}: ${d}/${m}/${y}`, size: "s" });
      }
    }
    if (qty > 1) b.push({ type: "text", text: `${qty} × ${money(l.unit_price, o)}`, size: "s" });
    if (l.grams != null && l.price_per_kg != null) {
      b.push({ type: "text", text: `${formatWeight(Math.abs(l.grams), o.lang)} × ${money(l.price_per_kg, o)}/${o.lang === "ar" ? "كغ" : "kg"}`, size: "s" });
    }
    if (l.discount) b.push({ type: "row", left: `  ${label(o, "discount")}`, right: money(-l.discount, o), size: "s" });
    if (l.staff_name) b.push({ type: "text", text: `${label(o, "staff")}: ${l.staff_name}`, size: "s" });
  }
  b.push({ type: "divider", style: "dashed" });
  if (sale.discount || sale.rounding) b.push({ type: "row", left: label(o, "subtotal"), right: money(sale.subtotal, o) });
  // Promotions, coupon and points by name; whatever is left is the cashier's own discount.
  const auto = (sale.discounts ?? []).reduce((n, d) => n + d.amount, 0);
  for (const d of sale.discounts ?? []) b.push({ type: "row", left: discountLabel(d.label, o), right: money(-d.amount, o) });
  if (sale.discount - auto) b.push({ type: "row", left: label(o, "discount"), right: money(-(sale.discount - auto), o) });
  if (sale.rounding) b.push({ type: "row", left: label(o, "rounding"), right: money(sale.rounding, o) });
  b.push({ type: "row", left: label(o, "total"), right: money(sale.total, o), bold: true, size: "l" });
  b.push({ type: "divider", style: "dashed" });
  for (const p of sale.payments) {
    b.push({ type: "row", left: label(o, p.method), right: money(p.amount, o) });
    if (p.method === "cash" && p.tendered !== null && p.change > 0) {
      b.push({ type: "row", left: `  ${label(o, "tendered")}`, right: money(p.tendered, o), size: "s" });
      b.push({ type: "row", left: `  ${label(o, "change")}`, right: money(p.change, o), size: "s" });
    }
  }
  if (extra.customerBalance !== undefined && sale.customer_name) {
    b.push({ type: "row", left: label(o, "balance"), right: money(extra.customerBalance, o), bold: true });
  }
  if (extra.points && sale.customer_name) {
    if (extra.points.earned) b.push({ type: "row", left: label(o, "pointsEarned"), right: `+${extra.points.earned}`, size: "s" });
    b.push({ type: "row", left: label(o, "points"), right: String(extra.points.balance), bold: true });
  }
  b.push({ type: "space", px: 8 });
  if (shop.receipt_footer) b.push({ type: "text", text: shop.receipt_footer, align: "center", size: "s" });
  b.push({ type: "text", text: label(o, "thanks"), align: "center", size: "m" });
  return b;
}

/** A promotion's label is stored "Français | عربي"; the receipt prints the till's language (both when bilingual). */
function discountLabel(stored: string, o: ReceiptOptions): string {
  const n = lineNames(stored);
  if (o.bilingual && n.ar !== n.fr) return `${o.lang === "ar" ? n.ar : n.fr} / ${o.lang === "ar" ? n.fr : n.ar}`;
  return o.lang === "ar" ? n.ar : n.fr;
}

export function zReportReceipt(shop: Shop, z: ZReport, o: ReceiptOptions, earnings?: StaffEarnings[]): Block[] {
  const L = (k: keyof ReceiptLabels) => label(o, k);
  const m = (n: number) => money(n, o);
  const b: Block[] = header(shop);
  b.push({ type: "text", text: L("zReport"), align: "center", size: "l", bold: true });
  b.push({ type: "row", left: L("shift"), right: `${z.shift.device_code} · ${z.shift.business_date}`, size: "s" });
  b.push({ type: "row", left: L("openedAt"), right: dateTime(z.shift.opened_at, o), size: "s" });
  b.push({ type: "row", left: L("openedBy"), right: z.shift.opened_by_name, size: "s" });
  if (z.shift.closed_at) {
    b.push({ type: "row", left: L("closedAt"), right: dateTime(z.shift.closed_at, o), size: "s" });
    b.push({ type: "row", left: L("closedBy"), right: z.shift.closed_by_name ?? "", size: "s" });
  }
  b.push({ type: "divider" });
  b.push({ type: "row", left: `${L("sales")} (${z.summary.saleCount})`, right: m(z.summary.netSales) });
  if (z.summary.lineDiscounts + z.summary.cartDiscounts) b.push({ type: "row", left: `  ${L("discount")}`, right: m(-(z.summary.lineDiscounts + z.summary.cartDiscounts)), size: "s" });
  b.push({ type: "row", left: `${L("refunds")} (${z.summary.refundCount})`, right: m(z.summary.refundTotal) });
  b.push({ type: "row", left: `${L("voids")} (${z.summary.voidCount})`, right: m(z.summary.voidTotal), size: "s" });
  b.push({ type: "row", left: L("net"), right: m(z.summary.net), bold: true, size: "l" });
  b.push({ type: "divider", style: "dashed" });
  b.push({ type: "text", text: L("payments"), bold: true });
  for (const p of z.payments) b.push({ type: "row", left: `  ${L(p.method)}`, right: m(p.amount) });
  if (z.credit.creditGiven || z.credit.repaymentsCash || z.credit.repaymentsTransfer) {
    b.push({ type: "row", left: L("creditGiven"), right: m(z.credit.creditGiven) });
    b.push({ type: "row", left: `${L("repayments")} (${L("cash")})`, right: m(z.credit.repaymentsCash) });
    if (z.credit.repaymentsTransfer) b.push({ type: "row", left: `${L("repayments")} (${L("transfer")})`, right: m(z.credit.repaymentsTransfer) });
  }
  b.push({ type: "divider", style: "dashed" });
  b.push({ type: "row", left: L("openingFloat"), right: m(z.cash.openingFloat) });
  b.push({ type: "row", left: `+ ${L("cashSales")}`, right: m(z.cash.cashSales) });
  if (z.cash.cashRefunds) b.push({ type: "row", left: `- ${L("cashRefunds")}`, right: m(z.cash.cashRefunds) });
  if (z.cash.cashRepayments) b.push({ type: "row", left: `+ ${L("repayments")}`, right: m(z.cash.cashRepayments) });
  if (z.cash.cashIn) b.push({ type: "row", left: `+ ${L("cashIn")}`, right: m(z.cash.cashIn) });
  if (z.cash.cashOut) b.push({ type: "row", left: `- ${L("cashOut")}`, right: m(z.cash.cashOut) });
  for (const mv of z.cashMovements) b.push({ type: "text", text: `   ${mv.kind === "in" ? "+" : "-"} ${m(mv.amount)}  ${mv.reason}`, size: "s" });
  b.push({ type: "row", left: L("expectedCash"), right: m(z.cash.expected), bold: true });
  if (z.cash.counted !== null) {
    b.push({ type: "row", left: L("countedCash"), right: m(z.cash.counted), bold: true });
    b.push({ type: "row", left: L("difference"), right: m(z.cash.difference ?? 0), bold: true, size: "l" });
  }
  if (earnings?.length) {
    b.push({ type: "divider", style: "dashed" });
    b.push({ type: "text", text: L("byStaff"), bold: true });
    for (const e of earnings) {
      b.push({ type: "row", left: `  ${e.staff_name} (${e.services})`, right: m(e.revenue) });
      b.push({ type: "row", left: `    ${L("commission")}`, right: m(e.commission), size: "s" });
    }
  } else if (z.byStaff.some((s) => s.key)) {
    b.push({ type: "divider", style: "dashed" });
    b.push({ type: "text", text: L("byStaff"), bold: true });
    for (const s of z.byStaff.filter((s) => s.key)) b.push({ type: "row", left: `  ${s.label}`, right: m(s.amount) });
  }
  if (z.byCategory.length) {
    b.push({ type: "divider", style: "dashed" });
    b.push({ type: "text", text: L("byCategory"), bold: true });
    for (const c of z.byCategory) {
      const names = c.label ? lineNames(c.label) : null;
      b.push({ type: "row", left: `  ${names ? (o.lang === "ar" ? names.ar : names.fr) : "—"}`, right: m(c.amount) });
    }
  }
  return b;
}

export function testPage(shop: Shop, o: ReceiptOptions, paper: number): Block[] {
  return [
    ...header(shop),
    { type: "text", text: label(o, "testPage"), align: "center", size: "l", bold: true },
    { type: "text", text: `${paper} mm`, align: "center" },
    { type: "text", text: "مرحبا بكم — Bienvenue", align: "center", size: "l" },
    { type: "row", left: "حلاقة رجالية", right: money(400, o) },
    { type: "row", left: "Coupe homme", right: money(400, o) },
    { type: "text", text: "0123456789 ٠١٢٣٤٥٦٧٨٩", align: "center" },
  ];
}

export function customerStatement(
  shop: Shop,
  customer: { name: string; phone: string; balance: number },
  entries: { kind: string; amount: number; created_at: string; sale_number: string | null; note: string }[],
  o: ReceiptOptions,
  kindLabel: (kind: string) => string,
): Block[] {
  const b: Block[] = header(shop);
  b.push({ type: "text", text: customer.name, align: "center", size: "l", bold: true });
  if (customer.phone) b.push({ type: "text", text: customer.phone, align: "center", size: "s" });
  b.push({ type: "divider", style: "dashed" });
  for (const e of entries) {
    b.push({ type: "row", left: `${dateTime(e.created_at, o).slice(0, 10)} ${kindLabel(e.kind)}`, right: money(e.amount, o), size: "s" });
    const sub = [e.sale_number, e.note].filter(Boolean).join(" · ");
    if (sub) b.push({ type: "text", text: `   ${sub}`, size: "s" });
  }
  b.push({ type: "divider" });
  b.push({ type: "row", left: label(o, "balance"), right: money(customer.balance, o), bold: true, size: "l" });
  return b;
}
