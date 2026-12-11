/**
 * Kitchen ticket: big order number, where it goes, and the dishes with their
 * options. No prices. Printed on the kitchen printer when one is set.
 */
import type { KitchenOrder } from "../modules/kitchen";
import { dateTime, type Block, type ReceiptOptions } from "./receipt";

export interface KitchenTicketLabels { title: string; note: string; added: string }

export function kitchenTicket(order: KitchenOrder, o: ReceiptOptions, l: KitchenTicketLabels, opts: { added?: boolean } = {}): Block[] {
  const name = (x: { name_fr: string; name_ar: string }) => (o.lang === "ar" ? x.name_ar || x.name_fr : x.name_fr || x.name_ar);
  const b: Block[] = [
    { type: "text", text: opts.added ? `${l.title} · ${l.added}` : l.title, align: "center", size: "m", bold: true },
    { type: "text", text: `N° ${order.number}`, align: "center", size: "xl", bold: true },
  ];
  if (order.label) b.push({ type: "text", text: order.label, align: "center", size: "l", bold: true });
  b.push({ type: "row", left: order.staff_name, right: dateTime(order.created_at, o), size: "s" });
  b.push({ type: "divider" });
  for (const line of order.lines) {
    b.push({ type: "text", text: `${line.qty} × ${name(line)}`, size: "l", bold: true });
    const opt = o.lang === "ar" ? line.options_ar || line.options_fr : line.options_fr || line.options_ar;
    if (opt) b.push({ type: "text", text: `   ${opt}`, size: "m" });
  }
  if (order.note) {
    b.push({ type: "divider", style: "dashed" });
    b.push({ type: "text", text: `${l.note}: ${order.note}`, size: "m", bold: true });
  }
  b.push({ type: "space", px: 12 });
  return b;
}
