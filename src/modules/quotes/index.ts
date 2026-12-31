/**
 * Quotes and pro forma invoices (hardware, auto parts, any shop selling to companies).
 *
 * A quote is a priced list for a customer that may or may not buy: it moves no
 * stock and no money. It is made from the checkout cart, printed on A4, kept
 * open until its validity date, and turned into a sale by loading it back into
 * the checkout. Lines are snapshots (name and price at the time of the quote),
 * so later price changes don't alter a quote already handed over.
 *
 * Status: open → converted (sold) or cancelled. "Expired" is derived from the
 * validity date, never stored, so extending a quote is just editing the date.
 */
import { audit } from "../../core/audit";
import type { PosContext } from "../../core/context";
import { one, scalar, type Db } from "../../core/db/types";
import type { ModuleManifest } from "../../core/modules";
import { requirePermission, type Actor } from "../../core/permissions";
import { computeTotals } from "../../core/sales";
import { assert, assertInt, isoNow, localDate, newId } from "../../core/util";

export const QUOTES_KEY = "quotes";
export const QUOTES_MANAGE = "quotes.manage";

const SCHEMA = /* sql */ `
CREATE TABLE quote (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('quote','proforma')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','converted','cancelled')),
  customer_id TEXT REFERENCES customer(id),
  client_name TEXT NOT NULL DEFAULT '',
  client_details TEXT NOT NULL DEFAULT '',
  valid_until TEXT,
  note TEXT NOT NULL DEFAULT '',
  subtotal INTEGER NOT NULL,
  discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0),
  rounding INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL CHECK (total >= 0),
  sale_id TEXT REFERENCES sale(id),
  cancel_reason TEXT NOT NULL DEFAULT '',
  staff_id TEXT NOT NULL REFERENCES staff(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (status <> 'converted' OR sale_id IS NOT NULL)
);
CREATE INDEX quote_status ON quote(status, created_at);
CREATE INDEX quote_customer ON quote(customer_id);

CREATE TABLE quote_line (
  id TEXT PRIMARY KEY,
  quote_id TEXT NOT NULL REFERENCES quote(id),
  item_id TEXT REFERENCES item(id),
  name_fr TEXT NOT NULL,
  name_ar TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0),
  grams INTEGER CHECK (grams IS NULL OR grams > 0),
  line_total INTEGER NOT NULL,
  position INTEGER NOT NULL
);
CREATE INDEX quote_line_quote ON quote_line(quote_id, position);
`;

/** The sale was a mistake: the quote goes back to open, so it can be charged again. */
async function afterSaleVoided({ tx, saleId, now }: { tx: Db; saleId: string; staffId: string; now: string }): Promise<void> {
  await tx.execute("UPDATE quote SET status = 'open', sale_id = NULL, updated_at = ? WHERE sale_id = ? AND status = 'converted'", [now, saleId]);
}

export const quotesModule: ModuleManifest = {
  key: QUOTES_KEY,
  migrations: [{ id: "quotes/0001", sql: SCHEMA }],
  permissions: [{ action: QUOTES_MANAGE, roles: ["manager", "cashier"] }],
  checkout: { afterSaleVoided },
};

export type QuoteKind = "quote" | "proforma";
export type QuoteStatus = "open" | "expired" | "converted" | "cancelled";

export interface QuoteLineInput {
  itemId: string | null;
  name_fr: string;
  name_ar: string;
  qty: number;
  unitPrice: number;
  discount?: number;
  /** Weighed goods: grams on the line (qty stays 1). */
  grams?: number | null;
}

export interface QuoteInput {
  /** Set to update an open quote; omit to create one. */
  id?: string;
  kind: QuoteKind;
  customerId?: string | null;
  clientName?: string;
  /** Free text printed under the client's name: address, NIF, RC... */
  clientDetails?: string;
  validUntil?: string | null;
  note?: string;
  discount?: number;
  lines: QuoteLineInput[];
}

const MAX_LINES = 200;

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/** Creates a quote, or replaces the content of an open one. Returns its id and number. */
export async function saveQuote(ctx: PosContext, actor: Actor, input: QuoteInput): Promise<{ id: string; number: number; total: number }> {
  await requirePermission(ctx.db, actor, QUOTES_MANAGE);
  assert(input.kind === "quote" || input.kind === "proforma", "invalid_input");
  assert(input.lines.length > 0, "empty_cart");
  assert(input.lines.length <= MAX_LINES, "too_many_lines");
  for (const l of input.lines) {
    assertInt(l.qty, "invalid_qty"); assert(l.qty > 0, "invalid_qty");
    assertInt(l.unitPrice); assert(l.unitPrice >= 0, "invalid_amount");
    assertInt(l.discount ?? 0); assert((l.discount ?? 0) >= 0 && (l.discount ?? 0) <= l.qty * l.unitPrice, "invalid_discount");
    assert(l.name_fr.trim() || l.name_ar.trim(), "name_required");
  }
  const discount = input.discount ?? 0;
  assertInt(discount); assert(discount >= 0, "invalid_discount");
  if (input.validUntil) assert(isDate(input.validUntil), "invalid_date");
  const now = isoNow(ctx.clock);
  return ctx.db.transaction(async (tx) => {
    const shop = await one<{ rounding_step: number }>(tx, "SELECT rounding_step FROM shop LIMIT 1");
    const totals = computeTotals(input.lines.map((l) => ({ qty: l.qty, unitPrice: l.unitPrice, discount: l.discount ?? 0 })), discount, shop?.rounding_step ?? 1);
    assert(totals.total >= 0, "invalid_discount");
    if (input.customerId) assert(await one(tx, "SELECT id FROM customer WHERE id = ? AND deleted_at IS NULL", [input.customerId]), "customer_not_found");
    let id = input.id;
    let number: number;
    const fields = [input.kind, input.customerId ?? null, input.clientName?.trim() ?? "", input.clientDetails?.trim() ?? "", input.validUntil || null, input.note?.trim() ?? "", totals.subtotal, discount, totals.rounding, totals.total];
    if (id) {
      const q = await one<{ number: number; status: string; total: number }>(tx, "SELECT number, status, total FROM quote WHERE id = ?", [id]);
      assert(q, "not_found");
      assert(q.status === "open", "quote_closed");
      number = q.number;
      await tx.execute(
        `UPDATE quote SET kind = ?, customer_id = ?, client_name = ?, client_details = ?, valid_until = ?, note = ?, subtotal = ?, discount = ?, rounding = ?, total = ?, updated_at = ? WHERE id = ?`,
        [...fields, now, id],
      );
      await tx.execute("DELETE FROM quote_line WHERE quote_id = ?", [id]);
      await audit(tx, { staffId: actor.id, action: "quote.update", entity: "quote", entityId: id, before: { total: q.total }, after: { total: totals.total }, now });
    } else {
      id = newId();
      number = (await scalar<number>(tx, "SELECT COALESCE(MAX(number), 0) + 1 FROM quote"))!;
      await tx.execute(
        `INSERT INTO quote (id, number, kind, customer_id, client_name, client_details, valid_until, note, subtotal, discount, rounding, total, staff_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, number, ...fields, actor.id, now, now],
      );
    }
    let pos = 0;
    for (const l of input.lines) {
      await tx.execute(
        "INSERT INTO quote_line (id, quote_id, item_id, name_fr, name_ar, qty, unit_price, discount, grams, line_total, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [newId(), id, l.itemId, l.name_fr.trim(), l.name_ar.trim(), l.qty, l.unitPrice, l.discount ?? 0, l.grams ?? null, l.qty * l.unitPrice - (l.discount ?? 0), pos++],
      );
    }
    return { id, number, total: totals.total };
  });
}

export interface QuoteRow {
  id: string;
  number: number;
  kind: QuoteKind;
  status: QuoteStatus;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  client_name: string;
  client_details: string;
  valid_until: string | null;
  note: string;
  subtotal: number;
  discount: number;
  rounding: number;
  total: number;
  sale_id: string | null;
  sale_number: string | null;
  cancel_reason: string;
  staff_name: string;
  created_at: string;
  updated_at: string;
}

export interface QuoteLine {
  id: string;
  item_id: string | null;
  name_fr: string;
  name_ar: string;
  qty: number;
  unit_price: number;
  discount: number;
  grams: number | null;
  line_total: number;
}

export interface QuoteDetail extends QuoteRow { lines: QuoteLine[] }

const SELECT = (today: string) => `SELECT q.id, q.number, q.kind,
  CASE WHEN q.status = 'open' AND q.valid_until IS NOT NULL AND q.valid_until < '${today}' THEN 'expired' ELSE q.status END AS status,
  q.customer_id, c.name AS customer_name, c.phone AS customer_phone, q.client_name, q.client_details, q.valid_until, q.note,
  q.subtotal, q.discount, q.rounding, q.total, q.sale_id, s.number AS sale_number, q.cancel_reason, st.name AS staff_name, q.created_at, q.updated_at
  FROM quote q LEFT JOIN customer c ON c.id = q.customer_id LEFT JOIN sale s ON s.id = q.sale_id JOIN staff st ON st.id = q.staff_id`;

const todayOf = (ctx: PosContext) => localDate(ctx.clock.now());

/** Newest first. open = still open (expired included); search by number, client, phone or note. */
export function listQuotes(ctx: PosContext, opts: { open?: boolean; search?: string } = {}): Promise<QuoteRow[]> {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (opts.open) where.push("q.status = 'open'");
  const s = opts.search?.trim();
  if (s) {
    const n = Number(s.replace(/^#/, ""));
    where.push("(q.number = ? OR lower(q.client_name) LIKE ? OR lower(COALESCE(c.name, '')) LIKE ? OR COALESCE(c.phone, '') LIKE ? OR lower(q.note) LIKE ?)");
    const like = `%${s.toLowerCase()}%`;
    args.push(Number.isInteger(n) ? n : -1, like, like, `%${s.replace(/\s/g, "")}%`, like);
  }
  return ctx.db.select<QuoteRow>(`${SELECT(todayOf(ctx))} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY q.created_at DESC LIMIT 300`, args);
}

export async function getQuote(ctx: PosContext, id: string): Promise<QuoteDetail | undefined> {
  const q = await one<QuoteRow>(ctx.db, `${SELECT(todayOf(ctx))} WHERE q.id = ?`, [id]);
  if (!q) return undefined;
  const lines = await ctx.db.select<QuoteLine>(
    "SELECT id, item_id, name_fr, name_ar, qty, unit_price, discount, grams, line_total FROM quote_line WHERE quote_id = ? ORDER BY position",
    [id],
  );
  return { ...q, lines };
}

async function requireOpen(tx: Db, id: string) {
  const q = await one<{ status: string }>(tx, "SELECT status FROM quote WHERE id = ?", [id]);
  assert(q, "not_found");
  assert(q.status === "open", "quote_closed");
}

/** Called after the checkout sold a quote loaded into the cart. */
export async function markQuoteConverted(ctx: PosContext, actor: Actor, id: string, saleId: string): Promise<void> {
  await requirePermission(ctx.db, actor, QUOTES_MANAGE);
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    await requireOpen(tx, id);
    assert(await one(tx, "SELECT id FROM sale WHERE id = ?", [saleId]), "not_found");
    await tx.execute("UPDATE quote SET status = 'converted', sale_id = ?, updated_at = ? WHERE id = ?", [saleId, now, id]);
    await audit(tx, { staffId: actor.id, action: "quote.convert", entity: "quote", entityId: id, after: { sale: saleId }, now });
  });
}

export async function cancelQuote(ctx: PosContext, actor: Actor, id: string, reason: string): Promise<void> {
  await requirePermission(ctx.db, actor, QUOTES_MANAGE);
  assert(reason.trim(), "reason_required");
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    await requireOpen(tx, id);
    await tx.execute("UPDATE quote SET status = 'cancelled', cancel_reason = ?, updated_at = ? WHERE id = ?", [reason.trim(), now, id]);
    await audit(tx, { staffId: actor.id, action: "quote.cancel", entity: "quote", entityId: id, after: { reason: reason.trim() }, now });
  });
}

// ---- Amount in words (French), printed at the foot of a pro forma ------------

const UNITS = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize"];
const TENS = ["", "dix", "vingt", "trente", "quarante", "cinquante", "soixante", "soixante", "quatre-vingt", "quatre-vingt"];

function below100(n: number): string {
  if (n <= 16) return UNITS[n]!;
  if (n < 20) return `dix-${UNITS[n - 10]}`;
  const t = Math.floor(n / 10);
  let u = n % 10;
  if (t === 7 || t === 9) u += 10;
  const head = TENS[t]!;
  if (u === 0) return t === 8 ? "quatre-vingts" : head;
  if ((u === 1 || u === 11) && t !== 8 && t !== 9) return `${head} et ${UNITS[u]}`;
  return `${head}-${below100(u)}`;
}

function below1000(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const head = h === 0 ? "" : h === 1 ? "cent" : `${UNITS[h]} cent${r === 0 ? "s" : ""}`;
  return [head, r ? below100(r) : ""].filter(Boolean).join(" ");
}

/** 1 250 → "mille deux cent cinquante". Whole numbers up to 999 999 999. */
export function numberToFrench(n: number): string {
  assertInt(n);
  if (n === 0) return "zéro";
  const parts: string[] = [];
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1000);
  const rest = n % 1000;
  if (millions) parts.push(`${millions === 1 ? "un" : below1000(millions)} million${millions > 1 ? "s" : ""}`);
  if (thousands) parts.push(thousands === 1 ? "mille" : `${below1000(thousands).replace(/cents$/, "cent")} mille`);
  if (rest) parts.push(below1000(rest));
  return parts.join(" ");
}

/** "Mille deux cent cinquante dinars algériens" (amount in whole dinars). */
export function amountInWords(dinars: number): string {
  const w = numberToFrench(Math.abs(dinars));
  return `${w.charAt(0).toUpperCase()}${w.slice(1)} dinar${Math.abs(dinars) > 1 ? "s" : ""} algérien${Math.abs(dinars) > 1 ? "s" : ""}`;
}
