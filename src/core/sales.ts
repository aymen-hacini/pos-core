import { audit } from "./audit";
import { isolateNumbers } from "./bidi";
import type { PosContext } from "./context";
import type { Db } from "./db/types";
import { one, scalar } from "./db/types";
import { customerBalance } from "./customers";
import { roundingAdjustment } from "./money";
import { enabledModules, type ModuleManifest, type PricedLine, type SaleAdjustment } from "./modules";
import { ACTIONS, can, requirePermission, type Actor } from "./permissions";
import { lineOptions, resolveOptions, type LineOption } from "./options";
import { lineSerials, normalizeSerial, serialOut, warrantyUntil, type LineSerial } from "./serials";
import { getLocalDevice } from "./shop";
import { requireOpenShift } from "./shifts";
import { assert, assertInt, localDate, newId } from "./util";

export type PaymentMethod = "cash" | "transfer" | "credit";

export interface CartLineInput {
  itemId: string;
  qty: number;
  /** Set only when overriding the catalog price (needs sale.price_override). */
  unitPrice?: number;
  /** Line discount in dinars (needs sale.discount). */
  discount?: number;
  /** Who did the service / made the sale on this line (barber, seller). */
  staffId?: string | null;
  /** Weighed goods: the weight in grams (qty must be 1; price comes from the price per kilo). */
  grams?: number;
  /** Weighed goods from a price-embedded scale label: the price printed by the scale. */
  scalePrice?: number;
  /** Options and extras picked for this line (option_choice ids); their prices add to the item's. */
  options?: string[];
  /** Items sold by serial number / IMEI: one serial per unit. */
  serials?: string[];
}

/** Price of a weight at a price per kilo, rounded to the dinar (half up). */
export function weighPrice(pricePerKg: number, grams: number): number {
  return Math.round((pricePerKg * grams) / 1000);
}

/** Largest weight one line can carry (100 kg): a typo guard. */
export const MAX_GRAMS = 100_000;

export interface PaymentInput {
  method: PaymentMethod;
  /** Amount applied to the sale. */
  amount: number;
  /** Cash only: what the customer handed over. Defaults to amount. */
  tendered?: number;
  reference?: string;
}

export interface SaleInput {
  lines: CartLineInput[];
  /** Cart-level discount in dinars (needs sale.discount). */
  discount?: number;
  customerId?: string | null;
  payments: PaymentInput[];
  note?: string;
  /** Loyalty points the customer spends on this ticket (loyalty module). */
  redeemPoints?: number;
  /** Coupon codes typed at the till (promotions module). */
  coupons?: string[];
}

export interface SaleRow {
  id: string;
  number: string;
  kind: "sale" | "refund";
  refund_of_id: string | null;
  shift_id: string;
  cashier_id: string;
  cashier_name: string;
  customer_id: string | null;
  customer_name: string | null;
  status: "completed" | "voided" | "refunded";
  subtotal: number;
  discount: number;
  rounding: number;
  total: number;
  business_date: string;
  note: string;
  void_reason: string | null;
  created_at: string;
}

export interface SaleLineRow {
  id: string;
  item_id: string | null;
  refund_of_line_id: string | null;
  name_snapshot: string;
  kind_snapshot: "product" | "service";
  qty: number;
  unit_price: number;
  list_price: number;
  discount: number;
  line_total: number;
  staff_id: string | null;
  staff_name: string | null;
  position: number;
  /** Units already given back through refunds (0 on refund rows). */
  refunded_qty: number;
  /** Weighed goods: grams on this line (negative on refunds) and the price per kilo. */
  grams: number | null;
  price_per_kg: number | null;
  /** Options and extras on this line (on a refund line, those of the line it gives back). */
  options: LineOption[];
  /** Serial numbers / IMEI on this line, with the warranty end date (on a refund line, those of the line it gives back). */
  serials: LineSerial[];
}

export interface PaymentRow {
  id: string;
  method: PaymentMethod;
  amount: number;
  tendered: number | null;
  change: number;
  reference: string;
}

export interface SaleDetail extends SaleRow {
  lines: SaleLineRow[];
  payments: PaymentRow[];
  refunds: SaleRow[];
  /** Promotions, coupons and points applied by the till (already in `discount`). */
  discounts: SaleDiscountRow[];
}

interface ItemRow {
  id: string;
  name_ar: string;
  name_fr: string;
  kind: "product" | "service";
  category_id: string | null;
  price: number;
  cost: number | null;
  active: number;
  deleted_at: string | null;
}

async function nextSaleNumber(tx: Db, deviceId: string, deviceCode: string, businessDate: string): Promise<string> {
  const n = await scalar<number>(tx, "SELECT COUNT(*) FROM sale WHERE device_id = ? AND business_date = ?", [deviceId, businessDate]);
  return `${deviceCode}-${businessDate.replaceAll("-", "")}-${String(n + 1).padStart(4, "0")}`;
}

function snapshotName(item: ItemRow): string {
  // Both names kept so a bilingual receipt can be reprinted later.
  if (item.name_ar && item.name_fr && item.name_ar !== item.name_fr) return `${item.name_fr} | ${item.name_ar}`;
  return item.name_fr || item.name_ar;
}

/** Splits "Coupe homme | حلاقة رجالية" back into its two names. */
export function lineNames(snapshot: string): { fr: string; ar: string } {
  const [fr, ar] = snapshot.split(" | ");
  return { fr: fr ?? snapshot, ar: isolateNumbers(ar ?? fr ?? snapshot) };
}

export interface SaleTotals {
  subtotal: number;
  discount: number;
  rounding: number;
  total: number;
}

/** Pure totals math shared by the checkout screen and createSale. */
export function computeTotals(
  lines: { qty: number; unitPrice: number; discount: number }[],
  cartDiscount: number,
  roundingStep: number,
): SaleTotals {
  const subtotal = lines.reduce((s, l) => s + l.qty * l.unitPrice - l.discount, 0);
  const afterDiscount = subtotal - cartDiscount;
  const rounding = roundingAdjustment(afterDiscount, roundingStep);
  return { subtotal, discount: cartDiscount, rounding, total: afterDiscount + rounding };
}

/**
 * Saves a completed sale: lines, payments, kridi entry and module hooks, all
 * in one transaction. Nothing is written unless every check passes, so a
 * power cut leaves either the whole sale or nothing.
 */
export async function createSale(ctx: PosContext, actor: Actor, input: SaleInput): Promise<{ id: string; number: string }> {
  await requirePermission(ctx.db, actor, ACTIONS.saleCreate);
  assert(input.lines.length > 0, "empty_cart");
  const now = ctx.clock.now();
  const nowIso = now.toISOString();
  const saleId = newId();

  return ctx.db.transaction(async (tx) => {
    const tctx = { ...ctx, db: tx };
    const shift = await requireOpenShift(tctx);
    const device = await getLocalDevice(tctx);
    const shop = await one<{ rounding_step: number }>(tx, "SELECT rounding_step FROM shop LIMIT 1");
    const modules = await enabledModules(tx, ctx.registry);
    const requireStaff = modules.some((m) => m.checkout?.requireStaffOnServiceLines);

    const canDiscount = await can(tx, actor.role, ACTIONS.saleDiscount);
    const canOverride = await can(tx, actor.role, ACTIONS.salePriceOverride);

    const prepared: {
      item: ItemRow;
      qty: number;
      unitPrice: number;
      discount: number;
      staffId: string | null;
      grams: number | null;
      perKg: number;
      options: LineOption[];
      optionIds: string[];
      serials: string[];
      warranty: string | null;
    }[] = [];
    const serialsInSale = new Set<string>();
    for (const l of input.lines) {
      assertInt(l.qty, "invalid_qty");
      assert(l.qty > 0, "invalid_qty");
      const item = await one<ItemRow>(tx, "SELECT id, name_ar, name_fr, kind, category_id, price, cost, active, deleted_at FROM item WHERE id = ?", [l.itemId]);
      assert(item && item.active === 1 && !item.deleted_at, "item_unavailable", undefined, { itemId: l.itemId });
      const model = await one(tx, "SELECT v.item_id FROM item_variant v JOIN item i ON i.id = v.item_id WHERE v.parent_id = ? AND i.active = 1 AND i.deleted_at IS NULL LIMIT 1", [item.id]);
      assert(!model, "pick_variant", undefined, { itemId: item.id });
      const weighed = await one(tx, "SELECT item_id FROM item_weight WHERE item_id = ?", [item.id]);
      let grams: number | null = null;
      let listPrice = item.price;
      if (weighed) {
        assert(l.qty === 1, "invalid_qty");
        if (l.scalePrice !== undefined) {
          // Price-embedded label: the scale's price is the price; the weight is worked back from it.
          assertInt(l.scalePrice);
          assert(l.scalePrice > 0, "invalid_amount");
          grams = item.price > 0 ? Math.round((l.scalePrice * 1000) / item.price) : 0;
          listPrice = l.scalePrice;
        } else {
          assert(l.grams !== undefined, "weight_required", undefined, { itemId: item.id });
          grams = l.grams;
          listPrice = weighPrice(item.price, grams);
        }
        assertInt(grams, "invalid_weight");
        assert(grams > 0 && grams <= MAX_GRAMS, "invalid_weight");
      } else {
        assert(l.grams === undefined && l.scalePrice === undefined, "not_weighed", undefined, { itemId: item.id });
      }
      // A variant (phone in a colour) follows its model's rule.
      const rule = await one<{ warranty_months: number }>(tx,
        `SELECT warranty_months FROM item_serial_rule WHERE item_id = ? OR item_id = (SELECT parent_id FROM item_variant WHERE item_id = ?) LIMIT 1`, [item.id, item.id]);
      const serials = (l.serials ?? []).map(normalizeSerial);
      if (rule) {
        assert(serials.length === l.qty, "serial_required", undefined, { itemId: item.id });
        for (const sn of serials) {
          assert(sn.length >= 3 && sn.length <= 40, "invalid_serial", undefined, { serial: sn });
          assert(!serialsInSale.has(sn), "serial_twice", undefined, { serial: sn });
          serialsInSale.add(sn);
          assert(!(await serialOut(tx, sn)), "serial_already_sold", undefined, { serial: sn });
        }
      } else {
        assert(serials.length === 0, "no_serial_for_item", undefined, { itemId: item.id });
      }
      const picked = await resolveOptions(tx, item.id, l.options ?? []);
      assert(!weighed || picked.ids.length === 0, "options_not_for_weighed");
      listPrice += picked.extra;
      const unitPrice = l.unitPrice ?? listPrice;
      assertInt(unitPrice);
      assert(unitPrice >= 0, "invalid_amount");
      if (unitPrice !== listPrice) assert(canOverride, "forbidden", "price override not allowed", { action: ACTIONS.salePriceOverride });
      const discount = l.discount ?? 0;
      assertInt(discount);
      assert(discount >= 0 && discount <= l.qty * unitPrice, "invalid_discount");
      if (discount > 0) assert(canDiscount, "forbidden", "discount not allowed", { action: ACTIONS.saleDiscount });
      const staffId = l.staffId ?? null;
      if (staffId) {
        const st = await one(tx, "SELECT id FROM staff WHERE id = ? AND active = 1 AND deleted_at IS NULL", [staffId]);
        assert(st, "staff_unavailable");
      }
      if (requireStaff && item.kind === "service") assert(staffId, "staff_required", "pick who did this service", { itemId: item.id });
      prepared.push({ item: { ...item, price: listPrice }, qty: l.qty, unitPrice, discount, staffId, grams, perKg: item.price, options: picked.options, optionIds: picked.ids, serials, warranty: rule ? warrantyUntil(now, rule.warranty_months) : null });
    }

    const cartDiscount = input.discount ?? 0;
    assertInt(cartDiscount);
    const gross = prepared.reduce((s, l) => s + l.qty * l.unitPrice - l.discount, 0);
    assert(cartDiscount >= 0 && cartDiscount <= gross, "invalid_discount");
    if (cartDiscount > 0) assert(canDiscount, "forbidden", "discount not allowed", { action: ACTIONS.saleDiscount });

    // Promotions, coupons and points: worked out here from the shop's own data.
    const priced: PricedLine[] = prepared.map((l, index) => ({
      index, itemId: l.item.id, categoryId: l.item.category_id, qty: l.qty, unitPrice: l.unitPrice, discount: l.discount,
      weighed: l.grams !== null, manual: l.discount > 0 || l.unitPrice !== l.item.price,
    }));
    const adjustments = await computeAdjustments(tx, modules, now, input, priced, gross - cartDiscount);
    const auto = adjustments.reduce((s, a) => s + a.amount, 0);
    assert(cartDiscount + auto <= gross, "invalid_discount");

    const totals = computeTotals(prepared, cartDiscount + auto, shop?.rounding_step ?? 1);

    // Payments must add up to the total exactly.
    let paid = 0;
    let creditAmount = 0;
    for (const p of input.payments) {
      assertInt(p.amount);
      assert(p.amount > 0, "invalid_amount");
      if (p.method === "cash") {
        const tendered = p.tendered ?? p.amount;
        assertInt(tendered);
        assert(tendered >= p.amount, "tendered_too_low");
      } else {
        assert(p.tendered === undefined || p.tendered === p.amount, "tendered_cash_only");
      }
      if (p.method === "credit") creditAmount += p.amount;
      paid += p.amount;
    }
    assert(paid === totals.total, "payment_mismatch", `payments ${paid} != total ${totals.total}`, { paid, total: totals.total });

    if (input.customerId) {
      const c = await one(tx, "SELECT id FROM customer WHERE id = ? AND deleted_at IS NULL", [input.customerId]);
      assert(c, "customer_not_found");
    }
    if (creditAmount > 0) {
      assert(input.customerId, "customer_required_for_credit");
      await requirePermission(tx, actor, ACTIONS.saleCredit);
      const limit = await scalar<number | null>(tx, "SELECT credit_limit FROM customer WHERE id = ?", [input.customerId]);
      if (limit !== null) {
        const balance = await customerBalance(tx, input.customerId);
        assert(balance + creditAmount <= limit, "credit_limit_exceeded", undefined, { balance, limit });
      }
    }

    const businessDate = localDate(now);
    const number = await nextSaleNumber(tx, device.id, device.code, businessDate);
    await tx.execute(
      `INSERT INTO sale (id, number, kind, device_id, shift_id, cashier_id, customer_id, subtotal, discount, rounding, total, business_date, note, created_at)
       VALUES (?, ?, 'sale', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [saleId, number, device.id, shift.id, actor.id, input.customerId ?? null, totals.subtotal, totals.discount, totals.rounding, totals.total, businessDate, input.note ?? "", nowIso],
    );
    let pos = 0;
    const lineIds: string[] = [];
    for (const l of prepared) {
      const lineId = newId();
      lineIds.push(lineId);
      await tx.execute(
        `INSERT INTO sale_line (id, sale_id, item_id, name_snapshot, kind_snapshot, category_id_snapshot, qty, unit_price, list_price, discount, line_total, staff_id, position)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [lineId, saleId, l.item.id, snapshotName(l.item), l.item.kind, l.item.category_id, l.qty, l.unitPrice, l.item.price, l.discount, l.qty * l.unitPrice - l.discount, l.staffId, pos++],
      );
      // What the goods cost the shop today (cost per kilo for weighed goods), for the profit view.
      if (l.item.cost !== null) {
        const cost = l.grams !== null ? Math.round((l.item.cost * l.grams) / 1000) : l.item.cost * l.qty;
        await tx.execute("INSERT INTO sale_line_cost (line_id, cost) VALUES (?, ?)", [lineId, cost]);
      }
      if (l.grams !== null) {
        await tx.execute("INSERT INTO sale_line_weight (line_id, grams, price_per_kg) VALUES (?, ?, ?)", [lineId, l.grams, l.perKg]);
      }
      for (let i = 0; i < l.serials.length; i++) {
        await tx.execute("INSERT INTO sale_line_serial (id, line_id, serial, warranty_until, position) VALUES (?, ?, ?, ?, ?)", [newId(), lineId, l.serials[i]!, l.warranty, i]);
      }
      for (let i = 0; i < l.options.length; i++) {
        const o = l.options[i]!;
        await tx.execute(
          "INSERT INTO sale_line_option (id, line_id, choice_id, group_snapshot, name_snapshot, price, position) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [newId(), lineId, l.optionIds[i]!, o.group, o.name, o.price, i],
        );
      }
      if (l.unitPrice !== l.item.price) {
        await audit(tx, { staffId: actor.id, action: "sale.price_override", entity: "sale", entityId: saleId, before: { itemId: l.item.id, price: l.item.price }, after: { price: l.unitPrice }, now: nowIso });
      }
    }
    for (const a of adjustments) {
      await tx.execute(
        "INSERT INTO sale_discount (id, sale_id, line_id, source, ref, label, amount, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [newId(), saleId, a.lineIndex != null ? lineIds[a.lineIndex] ?? null : null, a.source, a.ref, a.label, a.amount, nowIso],
      );
    }
    for (const p of input.payments) {
      const tendered = p.method === "cash" ? (p.tendered ?? p.amount) : null;
      await tx.execute(
        `INSERT INTO payment (id, sale_id, method, amount, tendered, change, reference, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [newId(), saleId, p.method, p.amount, tendered, tendered === null ? 0 : tendered - p.amount, p.reference ?? "", nowIso],
      );
    }
    if (creditAmount > 0) {
      await tx.execute(
        `INSERT INTO customer_ledger (id, customer_id, sale_id, shift_id, kind, amount, staff_id, created_at)
         VALUES (?, ?, ?, ?, 'credit_sale', ?, ?, ?)`,
        [newId(), input.customerId!, saleId, shift.id, creditAmount, actor.id, nowIso],
      );
    }
    for (const m of modules) await m.checkout?.afterSaleSaved?.({ tx, saleId, now: nowIso, input });
    return { id: saleId, number };
  });
}

/**
 * Cancels a sale made in the still-open shift (mistake, customer left).
 * Older sales must be refunded instead so closed Z-reports never change.
 */
export async function voidSale(ctx: PosContext, actor: Actor, saleId: string, reason: string): Promise<void> {
  await requirePermission(ctx.db, actor, ACTIONS.saleVoid);
  assert(reason.trim(), "reason_required");
  const nowIso = ctx.clock.now().toISOString();
  await ctx.db.transaction(async (tx) => {
    const shift = await requireOpenShift({ ...ctx, db: tx });
    const sale = await one<SaleRow>(tx, "SELECT * FROM sale WHERE id = ?", [saleId]);
    assert(sale, "not_found");
    assert(sale.kind === "sale" && sale.status === "completed", "cannot_void");
    assert(sale.shift_id === shift.id, "void_only_current_shift", "refund sales from earlier shifts instead");
    const refunds = await scalar<number>(tx, "SELECT COUNT(*) FROM sale WHERE refund_of_id = ?", [saleId]);
    assert(refunds === 0, "cannot_void_refunded");
    await tx.execute("UPDATE sale SET status = 'voided', void_reason = ?, voided_by = ?, voided_at = ? WHERE id = ?", [reason.trim(), actor.id, nowIso, saleId]);
    const credit = await scalar<number>(tx, "SELECT COALESCE(SUM(amount), 0) FROM customer_ledger WHERE sale_id = ? AND kind = 'credit_sale'", [saleId]);
    if (credit !== 0 && sale.customer_id) {
      await tx.execute(
        `INSERT INTO customer_ledger (id, customer_id, sale_id, shift_id, kind, amount, note, staff_id, created_at)
         VALUES (?, ?, ?, ?, 'adjustment', ?, ?, ?, ?)`,
        [newId(), sale.customer_id, saleId, shift.id, -credit, `void ${sale.number}`, actor.id, nowIso],
      );
    }
    const modules = await enabledModules(tx, ctx.registry);
    for (const m of modules) await m.checkout?.afterSaleVoided?.({ tx, saleId, staffId: actor.id, now: nowIso });
    await audit(tx, { staffId: actor.id, action: "sale.void", entity: "sale", entityId: saleId, before: { status: sale.status, total: sale.total }, after: { status: "voided", reason }, now: nowIso });
  });
}

export interface RefundInput {
  saleId: string;
  /** Lines and quantities to give back. Omit to refund everything still refundable. */
  lines?: { saleLineId: string; qty: number }[];
  method: PaymentMethod;
  reason: string;
}

/** Refunds part or all of a sale by writing a new linked refund sale with negative amounts. */
export async function refundSale(ctx: PosContext, actor: Actor, input: RefundInput): Promise<{ id: string; number: string; total: number }> {
  await requirePermission(ctx.db, actor, ACTIONS.saleRefund);
  assert(input.reason.trim(), "reason_required");
  const now = ctx.clock.now();
  const nowIso = now.toISOString();
  const refundId = newId();

  return ctx.db.transaction(async (tx) => {
    const tctx = { ...ctx, db: tx };
    const shift = await requireOpenShift(tctx);
    const device = await getLocalDevice(tctx);
    const orig = await one<SaleRow>(tx, "SELECT * FROM sale WHERE id = ?", [input.saleId]);
    assert(orig, "not_found");
    assert(orig.kind === "sale" && orig.status === "completed", "cannot_refund");
    if (input.method === "credit") assert(orig.customer_id, "customer_required_for_credit");

    const lines = await tx.select<Omit<SaleLineRow, "options" | "serials"> & { category_id_snapshot: string | null; refunded: number }>(
      `SELECT l.*, w.grams, w.price_per_kg, COALESCE((SELECT -SUM(r.qty) FROM sale_line r WHERE r.refund_of_line_id = l.id), 0) AS refunded
       FROM sale_line l LEFT JOIN sale_line_weight w ON w.line_id = l.id WHERE l.sale_id = ? ORDER BY l.position`,
      [orig.id],
    );
    const wanted = input.lines ?? lines.map((l) => ({ saleLineId: l.id, qty: l.qty - l.refunded })).filter((l) => l.qty > 0);
    assert(wanted.length > 0, "nothing_to_refund");

    const refundLines: { line: (typeof lines)[number]; qty: number; discount: number }[] = [];
    for (const w of wanted) {
      assertInt(w.qty, "invalid_qty");
      assert(w.qty > 0, "invalid_qty");
      const line = lines.find((l) => l.id === w.saleLineId);
      assert(line, "line_not_in_sale");
      assert(w.qty <= line.qty - line.refunded, "refund_exceeds_sold", undefined, { lineId: line.id });
      const remainingAfter = line.qty - line.refunded - w.qty;
      // Prorate the line discount; the last unit refunded takes whatever is left so it sums exactly.
      const prevDiscount = Math.round((line.discount * line.refunded) / line.qty);
      const discount = remainingAfter === 0 ? line.discount - prevDiscount : Math.round((line.discount * w.qty) / line.qty);
      refundLines.push({ line, qty: w.qty, discount });
    }

    const subtotal = -refundLines.reduce((s, r) => s + r.qty * r.line.unit_price - r.discount, 0);
    const prev = await one<{ total: number; discount: number }>(
      tx,
      "SELECT COALESCE(SUM(total), 0) AS total, COALESCE(SUM(discount), 0) AS discount FROM sale WHERE refund_of_id = ?",
      [orig.id],
    );
    const fullyRefunded = lines.every((l) => {
      const r = refundLines.find((x) => x.line.id === l.id);
      return l.qty - l.refunded - (r?.qty ?? 0) === 0;
    });
    let discount: number;
    let rounding: number;
    if (fullyRefunded) {
      // Make cumulative refunds equal the original total exactly.
      discount = -(orig.discount + prev!.discount);
      const needTotal = Math.min(0, -orig.total - prev!.total);
      rounding = needTotal - (subtotal - discount);
    } else {
      discount = orig.subtotal > 0 ? -Math.round((orig.discount * -subtotal) / orig.subtotal) : 0;
      // A ticket rounded down was paid less than its lines add up to: never give back more than is left of it.
      const left = Math.max(0, orig.total + prev!.total);
      rounding = Math.max(0, -left - (subtotal - discount));
    }
    const total = subtotal - discount + rounding;
    assert(total <= 0, "invalid_refund_total");

    const businessDate = localDate(now);
    const number = await nextSaleNumber(tx, device.id, device.code, businessDate);
    await tx.execute(
      `INSERT INTO sale (id, number, kind, refund_of_id, device_id, shift_id, cashier_id, customer_id, subtotal, discount, rounding, total, business_date, note, created_at)
       VALUES (?, ?, 'refund', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [refundId, number, orig.id, device.id, shift.id, actor.id, orig.customer_id, subtotal, discount, rounding, total, businessDate, input.reason.trim(), nowIso],
    );
    let pos = 0;
    for (const r of refundLines) {
      const lineId = newId();
      await tx.execute(
        `INSERT INTO sale_line (id, sale_id, item_id, refund_of_line_id, name_snapshot, kind_snapshot, category_id_snapshot, qty, unit_price, list_price, discount, line_total, staff_id, position)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [lineId, refundId, r.line.item_id, r.line.id, r.line.name_snapshot, r.line.kind_snapshot, r.line.category_id_snapshot, -r.qty, r.line.unit_price, r.line.list_price, -r.discount, -r.qty * r.line.unit_price + r.discount, r.line.staff_id, pos++],
      );
      // Weighed goods go back whole (the line is qty 1): the refund carries the weight, negative.
      if (r.line.grams !== null) {
        await tx.execute("INSERT INTO sale_line_weight (line_id, grams, price_per_kg) VALUES (?, ?, ?)", [lineId, -r.line.grams * r.qty, r.line.price_per_kg]);
      }
      // The goods come back at what they cost when sold.
      const cost = (await one<{ cost: number }>(tx, "SELECT cost FROM sale_line_cost WHERE line_id = ?", [r.line.id]))?.cost;
      if (cost != null) await tx.execute("INSERT INTO sale_line_cost (line_id, cost) VALUES (?, ?)", [lineId, -Math.round((cost * r.qty) / r.line.qty)]);
    }
    if (total !== 0) {
      await tx.execute(
        `INSERT INTO payment (id, sale_id, method, amount, tendered, change, reference, created_at) VALUES (?, ?, ?, ?, NULL, 0, '', ?)`,
        [newId(), refundId, input.method, total, nowIso],
      );
      if (input.method === "credit") {
        await tx.execute(
          `INSERT INTO customer_ledger (id, customer_id, sale_id, shift_id, kind, amount, note, staff_id, created_at)
           VALUES (?, ?, ?, ?, 'credit_sale', ?, ?, ?, ?)`,
          [newId(), orig.customer_id!, refundId, shift.id, total, `refund ${orig.number}`, actor.id, nowIso],
        );
      }
    }
    if (fullyRefunded) await tx.execute("UPDATE sale SET status = 'refunded' WHERE id = ?", [orig.id]);
    const modules = await enabledModules(tx, ctx.registry);
    for (const m of modules) await m.checkout?.afterRefundSaved?.({ tx, saleId: refundId, originalSaleId: orig.id, now: nowIso });
    await audit(tx, { staffId: actor.id, action: "sale.refund", entity: "sale", entityId: orig.id, after: { refundId, number, total, method: input.method, reason: input.reason }, now: nowIso });
    return { id: refundId, number, total };
  });
}

const SALE_SELECT = `SELECT s.*, st.name AS cashier_name, c.name AS customer_name
  FROM sale s JOIN staff st ON st.id = s.cashier_id LEFT JOIN customer c ON c.id = s.customer_id`;

export async function getSale(ctx: PosContext, id: string): Promise<SaleDetail | undefined> {
  const sale = await one<SaleRow>(ctx.db, `${SALE_SELECT} WHERE s.id = ?`, [id]);
  if (!sale) return undefined;
  const rows = await ctx.db.select<Omit<SaleLineRow, "options" | "serials">>(
    `SELECT l.*, st.name AS staff_name, w.grams, w.price_per_kg,
       COALESCE((SELECT -SUM(r.qty) FROM sale_line r WHERE r.refund_of_line_id = l.id), 0) AS refunded_qty
     FROM sale_line l LEFT JOIN staff st ON st.id = l.staff_id LEFT JOIN sale_line_weight w ON w.line_id = l.id
     WHERE l.sale_id = ? ORDER BY l.position`,
    [id],
  );
  const opts = await lineOptions(ctx.db, rows.map((l) => l.refund_of_line_id ?? l.id));
  const sns = await lineSerials(ctx.db, rows.map((l) => l.refund_of_line_id ?? l.id));
  const lines: SaleLineRow[] = rows.map((l) => ({ ...l, options: opts.get(l.refund_of_line_id ?? l.id) ?? [], serials: sns.get(l.refund_of_line_id ?? l.id) ?? [] }));
  const payments = await ctx.db.select<PaymentRow>("SELECT id, method, amount, tendered, change, reference FROM payment WHERE sale_id = ? ORDER BY created_at, rowid", [id]);
  const refunds = await ctx.db.select<SaleRow>(`${SALE_SELECT} WHERE s.refund_of_id = ? ORDER BY s.created_at`, [id]);
  return { ...sale, lines, payments, refunds, discounts: await saleDiscounts(ctx.db, id) };
}

export function listSales(ctx: PosContext, filter: { shiftId?: string; from?: string; to?: string; search?: string; limit?: number }): Promise<SaleRow[]> {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filter.shiftId) { where.push("s.shift_id = ?"); params.push(filter.shiftId); }
  if (filter.from) { where.push("s.business_date >= ?"); params.push(filter.from); }
  if (filter.to) { where.push("s.business_date <= ?"); params.push(filter.to); }
  if (filter.search?.trim()) { where.push("(s.number LIKE ? OR c.name LIKE ?)"); params.push(`%${filter.search.trim()}%`, `%${filter.search.trim()}%`); }
  params.push(filter.limit ?? 300);
  return ctx.db.select<SaleRow>(`${SALE_SELECT} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY s.created_at DESC LIMIT ?`, params);
}


/**
 * Runs the modules' automatic discounts in order. Each module sees what is left
 * to pay after the ones before it (points are spent after promotions).
 */
async function computeAdjustments(db: Db, modules: ModuleManifest[], now: Date, input: SaleInput, lines: PricedLine[], remaining: number): Promise<SaleAdjustment[]> {
  const out: SaleAdjustment[] = [];
  for (const m of modules) {
    if (!m.checkout?.adjustments) continue;
    const got = await m.checkout.adjustments({ tx: db, now, input, lines, remaining });
    for (const a of got) {
      assertInt(a.amount);
      if (a.amount <= 0) continue;
      const amount = Math.min(a.amount, remaining);
      if (amount <= 0) break;
      out.push({ ...a, amount });
      remaining -= amount;
    }
  }
  return out;
}

/**
 * The same automatic discounts, for the till to show while the cart is being
 * filled. Reads only; the sale works them out again when it is saved.
 */
export async function previewAdjustments(ctx: PosContext, input: SaleInput, lines: (Omit<PricedLine, "index" | "categoryId"> & { categoryId?: string | null })[], cartDiscount: number): Promise<SaleAdjustment[]> {
  if (!lines.length) return [];
  const modules = await enabledModules(ctx.db, ctx.registry);
  const cats = new Map((await ctx.db.select<{ id: string; category_id: string | null }>(
    `SELECT id, category_id FROM item WHERE id IN (${lines.map(() => "?").join(",")})`, lines.map((l) => l.itemId),
  )).map((r) => [r.id, r.category_id]));
  const priced = lines.map((l, index) => ({ ...l, index, categoryId: l.categoryId ?? cats.get(l.itemId) ?? null }));
  const gross = priced.reduce((s, l) => s + l.qty * l.unitPrice - l.discount, 0);
  return computeAdjustments(ctx.db, modules, ctx.clock.now(), input, priced, Math.max(0, gross - cartDiscount));
}

export interface SaleDiscountRow { id: string; line_id: string | null; source: string; ref: string | null; label: string; amount: number }

/** Automatic discounts on a sale (promotions, coupon, points), for the receipt. */
export function saleDiscounts(db: Db, saleId: string): Promise<SaleDiscountRow[]> {
  return db.select<SaleDiscountRow>("SELECT id, line_id, source, ref, label, amount FROM sale_discount WHERE sale_id = ? ORDER BY rowid", [saleId]);
}
