import { audit } from "./audit";
import type { PosContext } from "./context";
import type { SqlValue } from "./db/types";
import { ACTIONS, requirePermission, type Actor } from "./permissions";
import { isoNow, newId } from "./util";

/**
 * A ready-made list of products to start a shop from (barcode, French and Arabic name,
 * shelf). Shipped inside the app so it works offline; prices are left for the shop.
 * The grocery list comes from Open Food Facts (scripts/starter-catalogue.py).
 */
export interface StarterCatalog {
  source: string;
  categories: { key: string; fr: string; ar: string; color: string }[];
  /** [barcode, name_fr, name_ar, index in categories] */
  items: [string, string, string, number][];
}

export interface StarterResult {
  added: number;
  /** Barcodes the shop already had. */
  skipped: number;
  categories: number;
}

const CHUNK = 200;

/**
 * Adds the starter products of the chosen shelves (all by default), without prices.
 * Shelves reuse a category of the same name; barcodes already in the catalogue are left alone,
 * so loading twice adds nothing.
 */
export async function loadStarterCatalog(ctx: PosContext, actor: Actor, data: StarterCatalog, opts: { categories?: string[] } = {}): Promise<StarterResult> {
  await requirePermission(ctx.db, actor, ACTIONS.catalogManage);
  const keep = new Set(opts.categories ?? data.categories.map((c) => c.key));
  const now = isoNow(ctx.clock);
  let added = 0;
  let skipped = 0;
  let newCats = 0;
  await ctx.db.transaction(async (tx) => {
    const taken = new Set((await tx.select<{ barcode: string }>("SELECT barcode FROM item WHERE barcode IS NOT NULL AND deleted_at IS NULL")).map((r) => r.barcode));
    const existing = await tx.select<{ id: string; name_fr: string; name_ar: string }>("SELECT id, name_fr, name_ar FROM category WHERE deleted_at IS NULL");
    const order = (await tx.select<{ n: number }>("SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM category"))[0]?.n ?? 0;
    let itemOrder = (await tx.select<{ n: number }>("SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM item"))[0]?.n ?? 0;
    const catIds = new Map<number, { id: string; color: string }>();
    for (const [index, c] of data.categories.entries()) {
      if (!keep.has(c.key)) continue;
      const same = existing.find((e) => e.name_fr.trim().toLowerCase() === c.fr.toLowerCase() || e.name_ar.trim() === c.ar);
      if (same) { catIds.set(index, { id: same.id, color: c.color }); continue; }
      if (!data.items.some((i) => i[3] === index && !taken.has(i[0]))) { catIds.set(index, { id: "", color: c.color }); continue; }
      const id = newId();
      await tx.execute(
        "INSERT INTO category (id, name_ar, name_fr, sort_order, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [id, c.ar, c.fr, order + newCats, c.color, now, now],
      );
      newCats++;
      catIds.set(index, { id, color: c.color });
    }
    const rows: SqlValue[][] = [];
    for (const [barcode, fr, ar, cat] of data.items) {
      const c = catIds.get(cat);
      if (!c) continue;
      if (taken.has(barcode)) { skipped++; continue; }
      taken.add(barcode);
      rows.push([newId(), c.id, ar || fr, fr || ar, barcode, c.color, itemOrder++, now, now]);
    }
    // Many rows per statement: thousands of products load in a second, even over the Tauri bridge.
    for (let i = 0; i < rows.length; i += CHUNK) {
      const part = rows.slice(i, i + CHUNK);
      await tx.execute(
        `INSERT INTO item (id, category_id, name_ar, name_fr, kind, price, barcode, color, sort_order, created_at, updated_at)
         VALUES ${part.map(() => "(?, ?, ?, ?, 'product', 0, ?, ?, ?, ?, ?)").join(", ")}`,
        part.flat(),
      );
    }
    added = rows.length;
    await audit(tx, { staffId: actor.id, action: "catalog.starter_load", entity: "item", after: { added, skipped, categories: [...keep] }, now });
  });
  return { added, skipped, categories: newCats };
}

/** What the starter list knows about a barcode, to name a product scanned for the first time. */
export function starterProduct(data: StarterCatalog, barcode: string): { name_fr: string; name_ar: string; category: StarterCatalog["categories"][number] } | null {
  const row = data.items.find((i) => i[0] === barcode);
  if (!row) return null;
  return { name_fr: row[1], name_ar: row[2], category: data.categories[row[3]]! };
}

/** Products on sale with no price yet: a starter product, or one created without one. */
export function isUnpriced(item: { price: number; kind: string; barcode: string | null }): boolean {
  return item.price === 0 && item.kind === "product" && !!item.barcode;
}
