/**
 * Sizes and colours. A model (T-shirt) gets one item per size and colour
 * (T-shirt · M / Noir), each with its own price, barcode and stock. The
 * model stays in the catalogue as the tile the cashier taps; the variant is
 * what gets sold.
 */
import { audit } from "./audit";
import type { PosContext } from "./context";
import type { Db } from "./db/types";
import { one } from "./db/types";
import { ACTIONS, requirePermission, type Actor } from "./permissions";
import { assert, assertInt, isoNow, newId } from "./util";

export interface Variant {
  item_id: string;
  parent_id: string;
  size: string;
  color: string;
  position: number;
  price: number;
  barcode: string | null;
  active: number;
}

export interface VariantRowInput {
  size: string;
  color: string;
  price: number;
  barcode?: string | null;
}

/** Ready-made size lists for the editor. */
export const SIZE_SETS: Record<string, string[]> = {
  letters: ["XS", "S", "M", "L", "XL", "XXL"],
  numbers: ["36", "38", "40", "42", "44", "46"],
  shoes: ["38", "39", "40", "41", "42", "43", "44", "45"],
  kids: ["2A", "4A", "6A", "8A", "10A", "12A"],
};

const MAX_VARIANTS = 200;
const clean = (s: string) => s.trim().replace(/\s+/g, " ").slice(0, 24);

/** Live variants of a model, in grid order. */
export function listVariants(db: Db, parentId: string, opts: { includeInactive?: boolean } = {}): Promise<Variant[]> {
  return db.select<Variant>(
    `SELECT v.item_id, v.parent_id, v.size, v.color, v.position, i.price, i.barcode, i.active
     FROM item_variant v JOIN item i ON i.id = v.item_id
     WHERE v.parent_id = ? AND i.deleted_at IS NULL ${opts.includeInactive ? "" : "AND i.active = 1"}
     ORDER BY v.position`,
    [parentId],
  );
}

/** model id -> number of live variants, and the set of variant ids (hidden from the tiles). */
export async function variantIndex(ctx: PosContext): Promise<{ models: Map<string, number>; children: Set<string> }> {
  const rows = await ctx.db.select<{ item_id: string; parent_id: string; active: number }>(
    `SELECT v.item_id, v.parent_id, i.active FROM item_variant v JOIN item i ON i.id = v.item_id WHERE i.deleted_at IS NULL`,
  );
  const models = new Map<string, number>();
  const children = new Set<string>();
  for (const r of rows) {
    children.add(r.item_id);
    if (r.active) models.set(r.parent_id, (models.get(r.parent_id) ?? 0) + 1);
  }
  return { models, children };
}

export function variantName(base: string, size: string, color: string): string {
  return `${base} · ${[size, color].filter(Boolean).join(" / ")}`;
}

/**
 * Sets a model's grid. Each row is a size and colour; rows already there are
 * updated (price, barcode, back on sale), new ones become items, missing ones
 * are taken off sale (kept for past sales and stock history).
 */
export async function saveVariants(ctx: PosContext, actor: Actor, parentId: string, rows: VariantRowInput[]): Promise<void> {
  await requirePermission(ctx.db, actor, ACTIONS.catalogManage);
  const cleaned = rows.map((r) => ({ size: clean(r.size), color: clean(r.color), price: r.price, barcode: r.barcode?.trim() || null }));
  assert(cleaned.length <= MAX_VARIANTS, "too_many_variants");
  const keys = new Set<string>();
  for (const r of cleaned) {
    assert(r.size || r.color, "variant_needs_size_or_color");
    const k = `${r.size}\u0000${r.color}`;
    assert(!keys.has(k), "duplicate_variant", undefined, { size: r.size, color: r.color });
    keys.add(k);
    assertInt(r.price);
    assert(r.price >= 0, "invalid_amount");
  }
  const codes = cleaned.map((r) => r.barcode).filter(Boolean);
  assert(new Set(codes).size === codes.length, "barcode_taken");
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const parent = await one<{ id: string; kind: string; name_ar: string; name_fr: string; category_id: string | null; color: string; cost: number | null; deleted_at: string | null }>(
      tx, "SELECT id, kind, name_ar, name_fr, category_id, color, cost, deleted_at FROM item WHERE id = ?", [parentId],
    );
    assert(parent && !parent.deleted_at, "not_found");
    assert(parent.kind === "product", "variants_for_products");
    assert(!(await one(tx, "SELECT item_id FROM item_variant WHERE item_id = ?", [parentId])), "variant_of_variant");
    assert(!(await one(tx, "SELECT item_id FROM item_weight WHERE item_id = ?", [parentId])), "variants_not_for_weighed");
    const existing = await tx.select<{ item_id: string; size: string; color: string }>("SELECT item_id, size, color FROM item_variant WHERE parent_id = ?", [parentId]);
    const seen = new Set<string>();
    let pos = 0;
    for (const r of cleaned) {
      const old = existing.find((e) => e.size === r.size && e.color === r.color);
      const id = old?.item_id ?? newId();
      if (r.barcode) {
        const taken = await one(tx, "SELECT id FROM item WHERE barcode = ? AND deleted_at IS NULL AND id <> ?", [r.barcode, id]);
        assert(!taken, "barcode_taken", undefined, { barcode: r.barcode });
      }
      if (old) {
        seen.add(old.item_id);
        await tx.execute(
          "UPDATE item SET name_ar = ?, name_fr = ?, category_id = ?, price = ?, barcode = ?, active = 1, deleted_at = NULL, updated_at = ? WHERE id = ?",
          [variantName(parent.name_ar, r.size, r.color), variantName(parent.name_fr, r.size, r.color), parent.category_id, r.price, r.barcode, now, id],
        );
        await tx.execute("UPDATE item_variant SET position = ? WHERE item_id = ?", [pos++, id]);
      } else {
        await tx.execute(
          `INSERT INTO item (id, category_id, name_ar, name_fr, kind, price, cost, barcode, color, icon, active, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'product', ?, ?, ?, ?, '', 1, 0, ?, ?)`,
          [id, parent.category_id, variantName(parent.name_ar, r.size, r.color), variantName(parent.name_fr, r.size, r.color), r.price, parent.cost, r.barcode, parent.color, now, now],
        );
        await tx.execute("INSERT INTO item_variant (item_id, parent_id, size, color, position) VALUES (?, ?, ?, ?, ?)", [id, parentId, r.size, r.color, pos++]);
      }
    }
    for (const e of existing) {
      if (!seen.has(e.item_id)) await tx.execute("UPDATE item SET active = 0, updated_at = ? WHERE id = ?", [now, e.item_id]);
    }
    await audit(tx, { staffId: actor.id, action: "item.variants", entity: "item", entityId: parentId, after: { variants: cleaned.length }, now });
  });
}

/** Renames the variants after the model was renamed or moved to another category. */
export async function syncVariantNames(db: Db, parentId: string, now: string): Promise<void> {
  const parent = await one<{ name_ar: string; name_fr: string; category_id: string | null }>(db, "SELECT name_ar, name_fr, category_id FROM item WHERE id = ?", [parentId]);
  if (!parent) return;
  const vs = await db.select<{ item_id: string; size: string; color: string }>("SELECT item_id, size, color FROM item_variant WHERE parent_id = ?", [parentId]);
  for (const v of vs) {
    await db.execute("UPDATE item SET name_ar = ?, name_fr = ?, category_id = ?, updated_at = ? WHERE id = ?", [
      variantName(parent.name_ar, v.size, v.color), variantName(parent.name_fr, v.size, v.color), parent.category_id, now, v.item_id,
    ]);
  }
}

/** Every size and colour of a grid, in first-seen order (rows and columns of the picker). */
export function gridAxes(variants: Pick<Variant, "size" | "color">[]): { sizes: string[]; colors: string[] } {
  const sizes: string[] = [];
  const colors: string[] = [];
  for (const v of variants) {
    if (!sizes.includes(v.size)) sizes.push(v.size);
    if (!colors.includes(v.color)) colors.push(v.color);
  }
  return { sizes, colors };
}

/** Splits "S, M, L" into a clean list. Arabic keyboards type ، and ؛ instead of , and ;. */
export function parseList(raw: string): string[] {
  const out: string[] = [];
  for (const p of raw.split(/[,،;؛\n]+/)) {
    const v = clean(p);
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}
