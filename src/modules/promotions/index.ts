/**
 * Promotions and marketing.
 *
 * Offers (see engine.ts): percent or amount off (happy hour, end-of-day,
 * volume), buy X get Y, menus/bundles at a set price, coupons, birthday offer.
 * The sale works them out itself from this table, inside its transaction.
 *
 * Campaigns: pick customers (loyal, not seen for a while, birthday this month,
 * points to spend, kridi to repay) and send each a WhatsApp message through a
 * wa.me link, one tap per customer, with no paid API. Each send is noted so
 * nobody gets the same campaign twice.
 */
import type { PosContext } from "../../core/context";
import type { Db } from "../../core/db/types";
import { one } from "../../core/db/types";
import type { AdjustContext, ModuleManifest, SaleAdjustment } from "../../core/modules";
import { requirePermission, type Actor } from "../../core/permissions";
import { assert, assertInt, isoNow, newId, PosError } from "../../core/util";
import { applyPromotions, PromoError, type Promo, type PromoKind, type PromoRule } from "./engine";

export const PROMOTIONS_KEY = "promotions";
export const PROMOTIONS_MANAGE = "promotions.manage";

const SCHEMA = /* sql */ `
CREATE TABLE promotion (
  id TEXT PRIMARY KEY,
  name_fr TEXT NOT NULL DEFAULT '',
  name_ar TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('percent','amount','bxgy','bundle','coupon','birthday')),
  rule_json TEXT NOT NULL DEFAULT '{}',
  code TEXT CHECK (code IS NULL OR length(code) BETWEEN 3 AND 20),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  starts_on TEXT,
  ends_on TEXT,
  max_uses INTEGER CHECK (max_uses IS NULL OR max_uses > 0),
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  CHECK (name_fr <> '' OR name_ar <> ''),
  CHECK (kind <> 'coupon' OR code IS NOT NULL)
);
CREATE UNIQUE INDEX promotion_code ON promotion(upper(code)) WHERE code IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE campaign_send (
  id TEXT PRIMARY KEY,
  campaign TEXT NOT NULL,
  customer_id TEXT NOT NULL REFERENCES customer(id),
  staff_id TEXT REFERENCES staff(id),
  sent_at TEXT NOT NULL
);
CREATE INDEX campaign_send_campaign ON campaign_send(campaign, customer_id);

-- Customer screen: pictures and messages shown between customers.
CREATE TABLE display_slide (
  id TEXT PRIMARY KEY,
  image TEXT CHECK (image IS NULL OR (image LIKE 'data:image/%' AND length(image) <= 700000)),
  text_fr TEXT NOT NULL DEFAULT '',
  text_ar TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (image IS NOT NULL OR text_fr <> '' OR text_ar <> '')
);
`;

type Row = Omit<Promo, "rule"> & { rule_json: string };

const toPromo = ({ rule_json, ...r }: Row): Promo => ({ ...r, rule: JSON.parse(rule_json || "{}") as PromoRule });

export async function listPromotions(db: Db, opts: { all?: boolean } = {}): Promise<Promo[]> {
  const rows = await db.select<Row>(
    `SELECT id, name_fr, name_ar, kind, rule_json, code, active, starts_on, ends_on, max_uses FROM promotion
     WHERE deleted_at IS NULL ${opts.all ? "" : "AND active = 1"} ORDER BY position, created_at`,
  );
  return rows.map(toPromo);
}

/** Which of the coupons on this ticket are used up (max uses reached, voided sales not counted). */
async function usedUp(db: Db, promos: Promo[], coupons: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const p of promos.filter((x) => x.kind === "coupon" && x.max_uses && x.code && coupons.includes(x.code.toUpperCase()))) {
    const n = (await one<{ n: number }>(db,
      `SELECT COUNT(DISTINCT d.sale_id) AS n FROM sale_discount d JOIN sale s ON s.id = d.sale_id WHERE d.source = 'promo' AND d.ref = ? AND s.status <> 'voided'`, [p.id]))!.n;
    if (n >= p.max_uses!) out.add(p.id);
  }
  return out;
}

async function adjustments({ tx, now, input, lines }: AdjustContext): Promise<SaleAdjustment[]> {
  const promos = await listPromotions(tx);
  const coupons = (input.coupons ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean);
  if (!promos.length) {
    if (coupons.length) throw new PosError("coupon_unknown", undefined, { code: coupons[0] });
    return [];
  }
  const spent = await usedUp(tx, promos, coupons);
  for (const c of coupons) {
    const p = promos.find((x) => x.code?.toUpperCase() === c);
    if (p && spent.has(p.id)) throw new PosError("coupon_used_up", undefined, { code: c });
  }
  let birthday: string | null = null;
  const birthdayUsed = new Set<string>();
  if (input.customerId && promos.some((p) => p.kind === "birthday")) {
    birthday = (await one<{ birthday: string | null }>(tx, "SELECT birthday FROM customer_profile WHERE customer_id = ?", [input.customerId]))?.birthday ?? null;
    const since = new Date(now.getTime() - 300 * 86400_000).toISOString();
    // CROSS JOIN keeps SQLite on this customer's sales instead of every discount ever given.
    for (const r of await tx.select<{ ref: string }>(
      `SELECT DISTINCT d.ref FROM sale s CROSS JOIN sale_discount d ON d.sale_id = s.id
       WHERE d.source = 'promo' AND s.customer_id = ? AND s.status <> 'voided' AND s.created_at >= ?`, [input.customerId, since])) birthdayUsed.add(r.ref);
  }
  try {
    const hits = applyPromotions(promos, lines, { now, birthday, birthdayUsed, coupons });
    return hits.map((h) => ({ source: "promo", ref: h.promoId, label: h.label, amount: h.amount, lineIndex: h.lineIndex }));
  } catch (e) {
    if (e instanceof PromoError) throw new PosError(e.code, undefined, e.details);
    throw e;
  }
}

export const promotionsModule: ModuleManifest = {
  key: PROMOTIONS_KEY,
  migrations: [
    { id: "promotions/0001", sql: SCHEMA },
    // Shops set up before this module existed get it switched on.
    { id: "promotions/0002", sql: `INSERT OR IGNORE INTO module_setting (module_key, enabled, config_json, updated_at)
SELECT 'promotions', 1, '{}', strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE EXISTS (SELECT 1 FROM shop);` },
  ],
  permissions: [{ action: PROMOTIONS_MANAGE, roles: ["manager"] }],
  checkout: { adjustments },
};

export interface PromoInput {
  id?: string;
  name_fr: string;
  name_ar: string;
  kind: PromoKind;
  rule: PromoRule;
  code?: string | null;
  active?: boolean;
  starts_on?: string | null;
  ends_on?: string | null;
  max_uses?: number | null;
}

export async function savePromotion(ctx: PosContext, actor: Actor, p: PromoInput): Promise<string> {
  await requirePermission(ctx.db, actor, PROMOTIONS_MANAGE);
  assert(p.name_fr.trim() || p.name_ar.trim(), "name_required");
  const r = p.rule;
  for (const n of [r.value, r.minQty, r.buy, r.get, r.getPercent, r.price, r.minTotal]) if (n !== undefined) { assertInt(n); assert(n >= 0, "invalid_amount"); }
  if (p.kind === "percent" || p.kind === "birthday" || (p.kind === "coupon" && r.percent)) assert((r.value ?? 0) > 0 && (r.value ?? 0) <= 100, "invalid_percent");
  if (p.kind === "amount" || (p.kind === "coupon" && !r.percent)) assert((r.value ?? 0) > 0, "invalid_amount");
  if (p.kind === "bxgy") assert((r.buy ?? 0) >= 1 && (r.get ?? 0) >= 1, "invalid_qty");
  if (p.kind === "bundle") assert((r.groups?.length ?? 0) >= 2 && r.price !== undefined && r.price > 0, "bundle_incomplete");
  const code = p.kind === "coupon" ? (p.code ?? "").trim().toUpperCase().replace(/\s+/g, "") : null;
  if (p.kind === "coupon") assert(/^[A-Z0-9-]{3,20}$/.test(code!), "invalid_code");
  if (p.starts_on && p.ends_on) assert(p.starts_on <= p.ends_on, "invalid_date");
  const now = isoNow(ctx.clock);
  const id = p.id ?? newId();
  const v = [p.name_fr.trim(), p.name_ar.trim(), p.kind, JSON.stringify(r), code, p.active === false ? 0 : 1, p.starts_on || null, p.ends_on || null, p.max_uses ?? null];
  try {
    if (p.id) {
      const res = await ctx.db.execute(
        "UPDATE promotion SET name_fr = ?, name_ar = ?, kind = ?, rule_json = ?, code = ?, active = ?, starts_on = ?, ends_on = ?, max_uses = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
        [...v, now, id]);
      assert(res.changes === 1, "not_found");
    } else {
      await ctx.db.execute(
        "INSERT INTO promotion (id, name_fr, name_ar, kind, rule_json, code, active, starts_on, ends_on, max_uses, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [id, ...v, now, now]);
    }
  } catch (e) {
    if (String((e as Error)?.message ?? e).includes("UNIQUE")) throw new PosError("code_taken");
    throw e;
  }
  return id;
}

export async function setPromotionActive(ctx: PosContext, actor: Actor, id: string, active: boolean): Promise<void> {
  await requirePermission(ctx.db, actor, PROMOTIONS_MANAGE);
  await ctx.db.execute("UPDATE promotion SET active = ?, updated_at = ? WHERE id = ?", [active ? 1 : 0, isoNow(ctx.clock), id]);
}

export async function deletePromotion(ctx: PosContext, actor: Actor, id: string): Promise<void> {
  await requirePermission(ctx.db, actor, PROMOTIONS_MANAGE);
  const now = isoNow(ctx.clock);
  await ctx.db.execute("UPDATE promotion SET deleted_at = ?, updated_at = ? WHERE id = ?", [now, now, id]);
}

export interface PromoStats { promo_id: string; uses: number; amount: number }

/** How often each offer was used and what it gave away, over a period. */
export function promotionStats(db: Db, from: string, to: string): Promise<PromoStats[]> {
  return db.select<PromoStats>(
    `SELECT d.ref AS promo_id, COUNT(DISTINCT d.sale_id) AS uses, SUM(d.amount) AS amount FROM sale_discount d JOIN sale s ON s.id = d.sale_id
     WHERE d.source = 'promo' AND s.status <> 'voided' AND s.business_date BETWEEN ? AND ? GROUP BY d.ref`,
    [from, to],
  );
}

// ---- Customer screen slides -------------------------------------------------------

export interface Slide { id: string; image: string | null; text_fr: string; text_ar: string; position: number; active: number }

export function listSlides(db: Db, opts: { all?: boolean } = {}): Promise<Slide[]> {
  return db.select<Slide>(`SELECT id, image, text_fr, text_ar, position, active FROM display_slide ${opts.all ? "" : "WHERE active = 1"} ORDER BY position, created_at`);
}

export async function saveSlide(ctx: PosContext, actor: Actor, s: { id?: string; image: string | null; text_fr: string; text_ar: string; active?: boolean }): Promise<string> {
  await requirePermission(ctx.db, actor, PROMOTIONS_MANAGE);
  assert(s.image || s.text_fr.trim() || s.text_ar.trim(), "slide_empty");
  const now = isoNow(ctx.clock);
  const id = s.id ?? newId();
  if (s.id) {
    await ctx.db.execute("UPDATE display_slide SET image = ?, text_fr = ?, text_ar = ?, active = ?, updated_at = ? WHERE id = ?", [s.image, s.text_fr.trim(), s.text_ar.trim(), s.active === false ? 0 : 1, now, id]);
  } else {
    const pos = (await one<{ n: number }>(ctx.db, "SELECT COALESCE(MAX(position), 0) + 1 AS n FROM display_slide"))!.n;
    await ctx.db.execute("INSERT INTO display_slide (id, image, text_fr, text_ar, position, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [id, s.image, s.text_fr.trim(), s.text_ar.trim(), pos, s.active === false ? 0 : 1, now, now]);
  }
  return id;
}

export async function deleteSlide(ctx: PosContext, actor: Actor, id: string): Promise<void> {
  await requirePermission(ctx.db, actor, PROMOTIONS_MANAGE);
  await ctx.db.execute("DELETE FROM display_slide WHERE id = ?", [id]);
}
