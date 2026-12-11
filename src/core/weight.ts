/**
 * Goods sold by weight (fruit and vegetables, meat, bread by the kilo, nails...).
 *
 * A weighed item's catalog price is its price per kilo. At the checkout the
 * cashier types the weight (or the amount the customer wants), or scans the
 * label printed by the shop's scale. Scale labels are EAN-13 codes in the
 * in-store range: prefix (2 digits), the item's PLU, then the weight in grams
 * or the price in dinars, then a check digit.
 */
import type { PosContext } from "./context";
import { one } from "./db/types";
import { audit } from "./audit";
import { requirePermission, type Actor } from "./permissions";
import { getSetting, setSetting } from "./shop";
import { assert, isoNow } from "./util";

export interface ScaleConfig {
  /** Two-digit prefixes the scale prints (in-store range 20-29). 20 is left to the shop's own codes. */
  prefixes: string[];
  /** Digits of the PLU (4 or 5); the value takes the rest. */
  pluDigits: 4 | 5;
  /** What the value is: the weight in grams, or the price in dinars. */
  value: "weight" | "price";
}

export const DEFAULT_SCALE: ScaleConfig = { prefixes: ["21", "22", "23", "24", "25", "26", "27", "28", "29"], pluDigits: 5, value: "weight" };
const SCALE_KEY = "scale";

export const getScaleConfig = (ctx: PosContext) => getSetting<ScaleConfig>(ctx, SCALE_KEY, DEFAULT_SCALE);

export async function setScaleConfig(ctx: PosContext, actor: Actor, cfg: ScaleConfig): Promise<void> {
  await requirePermission(ctx.db, actor, "settings.manage");
  assert(cfg.prefixes.length > 0 && cfg.prefixes.every((p) => /^2\d$/.test(p)), "invalid_scale_prefix");
  assert(cfg.pluDigits === 4 || cfg.pluDigits === 5, "invalid_scale_format");
  await setSetting(ctx, SCALE_KEY, cfg);
}

function checkDigit(body12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(body12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}

export type ScaleLabel = { plu: string; grams: number } | { plu: string; price: number };

/** Reads a scale label, or null when the code is not one (wrong prefix, length or check digit). */
export function parseScaleBarcode(code: string, cfg: ScaleConfig): ScaleLabel | null {
  if (!/^\d{13}$/.test(code)) return null;
  if (!cfg.prefixes.includes(code.slice(0, 2))) return null;
  if (checkDigit(code.slice(0, 12)) !== Number(code[12])) return null;
  const plu = String(Number(code.slice(2, 2 + cfg.pluDigits)));
  const value = Number(code.slice(2 + cfg.pluDigits, 12));
  if (!value) return null;
  return cfg.value === "weight" ? { plu, grams: value } : { plu, price: value };
}

/** Builds a label the way a scale would (tests, and printing in-store labels later). */
export function makeScaleBarcode(prefix: string, plu: string, value: number, cfg: Pick<ScaleConfig, "pluDigits">): string {
  const valueDigits = 10 - cfg.pluDigits;
  const body = prefix + plu.padStart(cfg.pluDigits, "0") + String(value).padStart(valueDigits, "0");
  assert(body.length === 12, "invalid_scale_format");
  return body + checkDigit(body);
}

export interface WeighedInfo { item_id: string; plu: string | null }

/** item id -> PLU (or null) for every weighed item. */
export async function weighedMap(ctx: PosContext): Promise<Map<string, string | null>> {
  const rows = await ctx.db.select<WeighedInfo>("SELECT item_id, plu FROM item_weight");
  return new Map(rows.map((r) => [r.item_id, r.plu]));
}

export async function findItemByPlu(ctx: PosContext, plu: string): Promise<string | null> {
  const row = await one<{ item_id: string }>(
    ctx.db,
    `SELECT w.item_id FROM item_weight w JOIN item i ON i.id = w.item_id
     WHERE w.plu = ? AND i.active = 1 AND i.deleted_at IS NULL`,
    [String(Number(plu))],
  );
  return row?.item_id ?? null;
}

/** Turns "sold by weight" on or off for a product, with its scale PLU. */
export async function setWeighed(ctx: PosContext, actor: Actor, itemId: string, input: { weighed: boolean; plu?: string | null }): Promise<void> {
  await requirePermission(ctx.db, actor, "catalog.manage");
  const plu = input.plu?.trim() ? String(Number(input.plu.trim())) : null;
  if (plu !== null) assert(/^\d{1,6}$/.test(plu) && plu !== "0", "invalid_plu");
  await ctx.db.transaction(async (tx) => {
    const before = await one<WeighedInfo>(tx, "SELECT item_id, plu FROM item_weight WHERE item_id = ?", [itemId]);
    if (!input.weighed) {
      if (before) await tx.execute("DELETE FROM item_weight WHERE item_id = ?", [itemId]);
    } else {
      const model = await one(tx, "SELECT item_id FROM item_variant WHERE parent_id = ? OR item_id = ? LIMIT 1", [itemId, itemId]);
      assert(!model, "variants_not_for_weighed");
      if (plu) {
        const taken = await one<{ item_id: string }>(tx, "SELECT item_id FROM item_weight WHERE plu = ? AND item_id <> ?", [plu, itemId]);
        assert(!taken, "plu_taken", undefined, { plu });
      }
      await tx.execute(
        `INSERT INTO item_weight (item_id, plu, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(item_id) DO UPDATE SET plu = excluded.plu, updated_at = excluded.updated_at`,
        [itemId, plu, isoNow(ctx.clock)],
      );
    }
    if ((before?.plu ?? null) !== (input.weighed ? plu : null) || !!before !== input.weighed) {
      await audit(tx, { staffId: actor.id, action: "item.weighed", entity: "item", entityId: itemId, before: before ?? null, after: input.weighed ? { plu } : null, now: isoNow(ctx.clock) });
    }
  });
}

/** "1,250 kg" / "750 g" in the shop's language decimal style. */
export function formatWeight(grams: number, lang: "ar" | "fr"): string {
  const abs = Math.abs(grams);
  const sign = grams < 0 ? "-" : "";
  if (abs < 1000) return `${sign}${abs} ${lang === "ar" ? "غ" : "g"}`;
  const kg = (abs / 1000).toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
  return `${sign}${lang === "fr" ? kg.replace(".", ",") : kg} ${lang === "ar" ? "كغ" : "kg"}`;
}

/** Parses what a cashier types for a weight: "1,25" or "1.25" kg, or "750g". */
export function parseWeightInput(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(",", ".").replace(/\s+/g, "");
  const g = s.match(/^(\d+)g$/);
  if (g) return Number(g[1]) || null;
  const kg = s.replace(/kg$/, "");
  if (!/^\d+(\.\d{0,3})?$/.test(kg)) return null;
  const grams = Math.round(Number(kg) * 1000);
  return grams > 0 ? grams : null;
}
