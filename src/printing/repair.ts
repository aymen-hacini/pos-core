/**
 * The claim slip given when a device is left for repair, and the copy kept
 * with the device. Same blocks as the receipts, so it prints on the same
 * printers and in both languages.
 */
import type { RepairDetail } from "../modules/repairs";
import type { Shop } from "../core/shop";
import { dateTime, header, money, type Block, type ReceiptOptions } from "./receipt";

export interface RepairSlipLabels {
  title: string; copy: string; number: string; date: string; customer: string; phone: string; device: string; serial: string;
  problem: string; accessories: string; estimate: string; deposit: string; promised: string; footer: string;
}

export function repairSlip(shop: Shop, t: RepairDetail, o: ReceiptOptions, l: RepairSlipLabels, copy = false): Block[] {
  const b: Block[] = copy ? [] : header(shop);
  b.push({ type: "text", text: copy ? `${l.copy} · ${l.title}` : l.title, align: "center", size: "l", bold: true });
  b.push({ type: "text", text: `N° ${t.number}`, align: "center", size: "xl", bold: true });
  b.push({ type: "row", left: l.date, right: dateTime(t.created_at, o), size: "s" });
  b.push({ type: "divider", style: "dashed" });
  b.push({ type: "row", left: l.customer, right: t.customer_name });
  if (t.customer_phone) b.push({ type: "row", left: l.phone, right: t.customer_phone });
  b.push({ type: "row", left: l.device, right: t.device, bold: true });
  if (t.serial) b.push({ type: "row", left: l.serial, right: t.serial, size: "s" });
  b.push({ type: "text", text: `${l.problem}: ${t.problem}` });
  if (t.accessories) b.push({ type: "text", text: `${l.accessories}: ${t.accessories}`, size: "s" });
  b.push({ type: "divider", style: "dashed" });
  if (t.estimate !== null) b.push({ type: "row", left: l.estimate, right: money(t.estimate, o) });
  if (t.deposit > 0) b.push({ type: "row", left: l.deposit, right: money(t.deposit, o), bold: true });
  if (t.promised_on) {
    const [y, m, d] = t.promised_on.split("-");
    b.push({ type: "row", left: l.promised, right: `${d}/${m}/${y}`, bold: true });
  }
  if (!copy) {
    b.push({ type: "space", px: 8 });
    b.push({ type: "text", text: l.footer, align: "center", size: "s" });
  }
  return b;
}
