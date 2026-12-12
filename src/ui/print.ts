import { customerBalance } from "../core/customers";
import { zReport } from "../core/reports";
import { getSale } from "../core/sales";
import { scopeShift } from "../core/reports";
import { i18n } from "../i18n";
import { staffEarnings, SERVICES_KEY } from "../modules/services";
import { getRepair } from "../modules/repairs";
import { getQuote } from "../modules/quotes";
import { getKitchenOrder } from "../modules/kitchen";
import { getPreorder, productionList } from "../modules/preorders";
import { preorderSlip, productionSheet, type PreorderSlipLabels, type ProductionLabels } from "../printing/preorder";
import { kitchenTicket, type KitchenTicketLabels } from "../printing/kitchen";
import { renderQuoteHtml, type QuoteLabels } from "../printing/quote";
import { formatDzd } from "../core/money";
import { formatWeight } from "../core/weight";
import { printHtml } from "./export";
import { printBlocks } from "../printing/printer";
import { repairSlip, type RepairSlipLabels } from "../printing/repair";
import { LOYALTY_KEY, pointsBalance, salePoints } from "../modules/loyalty";
import { customerStatement, saleReceipt, zReportReceipt, testPage, type ReceiptLabels, type ReceiptOptions } from "../printing/receipt";
import { getCustomer, ledger } from "../core/customers";
import { errorText } from "./components/kit";
import { ctx, usePos } from "./store";

/** Receipts follow the shop language (not the logged-in user's), optionally bilingual. */
function receiptOptions(): ReceiptOptions {
  const shop = usePos.getState().shop!;
  const lang = shop.language;
  const other = lang === "ar" ? "fr" : "ar";
  return {
    lang,
    bilingual: shop.receipt_bilingual === 1,
    numerals: shop.numerals,
    labels: i18n.getResourceBundle(lang, "translation").receipt as ReceiptLabels,
    altLabels: i18n.getResourceBundle(other, "translation").receipt as ReceiptLabels,
  };
}

async function run(fn: () => Promise<void>): Promise<boolean> {
  try {
    await fn();
    return true;
  } catch (e) {
    usePos.getState().toast("error", i18n.t("errors.printer", { message: errorText(e) }));
    return false;
  }
}

export function printSale(saleId: string, opts: { reprint?: boolean; openDrawer?: boolean } = {}) {
  return run(async () => {
    const { shop, printer } = usePos.getState();
    const sale = await getSale(ctx(), saleId);
    if (!sale || !shop) return;
    const balance = sale.customer_id ? await customerBalance(ctx().db, sale.customer_id) : undefined;
    const points = sale.customer_id && usePos.getState().modules.has(LOYALTY_KEY)
      ? { earned: await salePoints(ctx().db, sale.id), balance: await pointsBalance(ctx().db, sale.customer_id) }
      : undefined;
    const o = receiptOptions();
    await printBlocks(printer, saleReceipt(shop, sale, o, { reprint: opts.reprint, customerBalance: balance, points }), {
      dir: o.lang === "ar" ? "rtl" : "ltr",
      openDrawer: opts.openDrawer,
    });
  });
}

export function printZ(shiftId: string) {
  return run(async () => {
    const { shop, printer, modules } = usePos.getState();
    if (!shop) return;
    const z = await zReport(ctx(), shiftId);
    const earnings = modules.has(SERVICES_KEY) ? await staffEarnings(ctx().db, scopeShift(shiftId)) : undefined;
    const o = receiptOptions();
    await printBlocks(printer, zReportReceipt(shop, z, o, earnings), { dir: o.lang === "ar" ? "rtl" : "ltr" });
  });
}

export function printTest() {
  return run(async () => {
    const { shop, printer } = usePos.getState();
    if (!shop) return;
    const o = receiptOptions();
    await printBlocks(printer, testPage(shop, o, printer.paper), { dir: o.lang === "ar" ? "rtl" : "ltr", openDrawer: true });
  });
}

export function printStatement(customerId: string) {
  return run(async () => {
    const { shop, printer } = usePos.getState();
    const c = await getCustomer(ctx(), customerId);
    if (!shop || !c) return;
    const entries = (await ledger(ctx(), customerId)).slice(-40);
    const o = receiptOptions();
    const kind = (k: string) => i18n.getFixedT(o.lang)(`customers.kinds.${k}`);
    await printBlocks(printer, customerStatement(shop, c, entries, o, kind), { dir: o.lang === "ar" ? "rtl" : "ltr" });
  });
}

/** The claim slip for the customer, then a short copy to tape on the device. */
export function printRepairSlip(ticketId: string) {
  return run(async () => {
    const { shop, printer } = usePos.getState();
    const t = await getRepair(ctx(), ticketId);
    if (!shop || !t) return;
    const o = receiptOptions();
    const labels = i18n.getResourceBundle(o.lang, "translation").repairs.slip as RepairSlipLabels;
    const dir = o.lang === "ar" ? "rtl" : "ltr";
    await printBlocks(printer, repairSlip(shop, t, o, labels), { dir });
    await printBlocks(printer, repairSlip(shop, t, o, labels, true), { dir });
  });
}

/** A4 quote / pro forma in the shop's language; the print dialog also saves it as PDF. */
export function printQuote(quoteId: string) {
  return run(async () => {
    const shop = usePos.getState().shop;
    const q = await getQuote(ctx(), quoteId);
    if (!shop || !q) return;
    const lang = shop.language;
    const bundle = i18n.getResourceBundle(lang, "translation");
    const money = (n: number) => formatDzd(n, shop.numerals, bundle.receipt.currency as string);
    const qty = (l: { qty: number; grams: number | null }) => (l.grams ? formatWeight(l.grams, lang) : String(l.qty));
    printHtml(renderQuoteHtml(shop, q, bundle.quotes.print as QuoteLabels, money, lang, qty));
  });
}

/** Kitchen ticket, on the kitchen printer when one is set. Follows the shop language. */
export function printKitchenTicket(orderId: string, opts: { added?: boolean } = {}) {
  return run(async () => {
    const { printer } = usePos.getState();
    const order = await getKitchenOrder(ctx(), orderId);
    if (!order) return;
    const o = receiptOptions();
    const labels = i18n.getResourceBundle(o.lang, "translation").kitchen.ticket as KitchenTicketLabels;
    const cfg = printer.kitchen ? { ...printer, target: printer.kitchen } : printer;
    await printBlocks(cfg, kitchenTicket(order, o, labels, opts), { dir: o.lang === "ar" ? "rtl" : "ltr" });
  });
}

/** Pre-order slip for the customer, then the copy kept with the order. */
export function printPreorderSlip(id: string) {
  return run(async () => {
    const { shop, printer } = usePos.getState();
    const p = await getPreorder(ctx(), id);
    if (!shop || !p) return;
    const o = receiptOptions();
    const labels = i18n.getResourceBundle(o.lang, "translation").preorders.slip as PreorderSlipLabels;
    const dir = o.lang === "ar" ? "rtl" : "ltr";
    await printBlocks(printer, preorderSlip(shop, p, o, labels), { dir });
    await printBlocks(printer, preorderSlip(shop, p, o, labels, true), { dir });
  });
}

/** The day's production list (what to make for the orders). */
export function printProduction(day: string) {
  return run(async () => {
    const { printer } = usePos.getState();
    const rows = await productionList(ctx(), day);
    const o = receiptOptions();
    const labels = i18n.getResourceBundle(o.lang, "translation").preorders.production as ProductionLabels;
    await printBlocks(printer, productionSheet(day, rows, o, labels), { dir: o.lang === "ar" ? "rtl" : "ltr" });
  });
}
