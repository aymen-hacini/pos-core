import { audit } from "./audit";
import { isolateNumbers } from "./bidi";
import type { PosContext } from "./context";
import { one } from "./db/types";
import { ACTIONS, requirePermission, type Actor } from "./permissions";
import { assert, assertInt, isoNow, newId } from "./util";
import { syncVariantNames } from "./variants";

export interface Category {
  id: string;
  name_ar: string;
  name_fr: string;
  sort_order: number;
  color: string;
}

export interface Item {
  id: string;
  category_id: string | null;
  name_ar: string;
  name_fr: string;
  kind: "product" | "service";
  price: number;
  cost: number | null;
  barcode: string | null;
  track_stock: number;
  color: string;
  icon: string;
  sort_order: number;
  active: number;
}

export function listCategories(ctx: PosContext): Promise<Category[]> {
  return ctx.db.select<Category>(
    "SELECT id, name_ar, name_fr, sort_order, color FROM category WHERE deleted_at IS NULL ORDER BY sort_order, name_fr",
  );
}

export function listItems(ctx: PosContext, opts: { includeInactive?: boolean; categoryId?: string; search?: string } = {}): Promise<Item[]> {
  const where = ["deleted_at IS NULL"];
  const params: string[] = [];
  if (!opts.includeInactive) where.push("active = 1");
  if (opts.categoryId) { where.push("category_id = ?"); params.push(opts.categoryId); }
  if (opts.search?.trim()) {
    // Names match anywhere; a barcode matches from its start, so a few typed digits find it.
    where.push("(name_ar LIKE ? OR name_fr LIKE ? OR barcode LIKE ?)");
    const q = `%${opts.search.trim()}%`;
    params.push(q, q, `${opts.search.trim()}%`);
  }
  return ctx.db.select<Item>(
    `SELECT id, category_id, name_ar, name_fr, kind, price, cost, barcode, track_stock, color, icon, sort_order, active
     FROM item WHERE ${where.join(" AND ")} ORDER BY sort_order, name_fr`,
    params,
  );
}

export async function getItem(ctx: PosContext, id: string): Promise<Item | undefined> {
  return one<Item>(ctx.db, "SELECT * FROM item WHERE id = ?", [id]);
}

/** The live item with this barcode (scanned or typed), if any. */
export async function findItemByBarcode(ctx: PosContext, code: string): Promise<Item | undefined> {
  const c = code.trim();
  if (!c) return undefined;
  return one<Item>(
    ctx.db,
    `SELECT id, category_id, name_ar, name_fr, kind, price, cost, barcode, track_stock, color, icon, sort_order, active
     FROM item WHERE barcode = ? AND deleted_at IS NULL`,
    [c],
  );
}

export interface CategoryInput {
  name_ar: string;
  name_fr: string;
  color?: string;
  sort_order?: number;
}

export async function saveCategory(ctx: PosContext, actor: Actor, input: CategoryInput & { id?: string }): Promise<string> {
  await requirePermission(ctx.db, actor, ACTIONS.catalogManage);
  assert(input.name_ar.trim() || input.name_fr.trim(), "name_required");
  const ar = input.name_ar.trim() || input.name_fr.trim();
  const fr = input.name_fr.trim() || input.name_ar.trim();
  const now = isoNow(ctx.clock);
  const id = input.id ?? newId();
  if (input.id) {
    await ctx.db.execute(
      "UPDATE category SET name_ar = ?, name_fr = ?, color = COALESCE(?, color), sort_order = COALESCE(?, sort_order), updated_at = ? WHERE id = ?",
      [ar, fr, input.color ?? null, input.sort_order ?? null, now, id],
    );
  } else {
    await ctx.db.execute(
      `INSERT INTO category (id, name_ar, name_fr, color, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, COALESCE(?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM category)), ?, ?)`,
      [id, ar, fr, input.color ?? "#64748b", input.sort_order ?? null, now, now],
    );
  }
  return id;
}

export async function deleteCategory(ctx: PosContext, actor: Actor, id: string): Promise<void> {
  await requirePermission(ctx.db, actor, ACTIONS.catalogManage);
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    await tx.execute("UPDATE item SET category_id = NULL, updated_at = ? WHERE category_id = ?", [now, id]);
    await tx.execute("UPDATE category SET deleted_at = ?, updated_at = ? WHERE id = ?", [now, now, id]);
  });
}

export interface ItemInput {
  category_id: string | null;
  name_ar: string;
  name_fr: string;
  kind: "product" | "service";
  price: number;
  cost?: number | null;
  barcode?: string | null;
  color?: string;
  icon?: string;
  active?: boolean;
}

export async function saveItem(ctx: PosContext, actor: Actor, input: ItemInput & { id?: string }): Promise<string> {
  await requirePermission(ctx.db, actor, ACTIONS.catalogManage);
  assert(input.name_ar.trim() || input.name_fr.trim(), "name_required");
  assertInt(input.price);
  assert(input.price >= 0, "invalid_amount");
  if (input.cost != null) { assertInt(input.cost); assert(input.cost >= 0, "invalid_amount"); }
  const ar = input.name_ar.trim() || input.name_fr.trim();
  const fr = input.name_fr.trim() || input.name_ar.trim();
  const barcode = input.barcode?.trim() || null;
  const now = isoNow(ctx.clock);
  const id = input.id ?? newId();
  await ctx.db.transaction(async (tx) => {
    if (barcode) {
      const taken = await one<{ id: string }>(tx, "SELECT id FROM item WHERE barcode = ? AND deleted_at IS NULL AND id <> ?", [barcode, id]);
      assert(!taken, "barcode_taken");
    }
    if (input.id) {
      const before = await one<Item>(tx, "SELECT * FROM item WHERE id = ?", [id]);
      assert(before, "not_found");
      await tx.execute(
        `UPDATE item SET category_id = ?, name_ar = ?, name_fr = ?, kind = ?, price = ?, cost = ?, barcode = ?,
         color = COALESCE(?, color), icon = COALESCE(?, icon), active = ?, updated_at = ? WHERE id = ?`,
        [input.category_id, ar, fr, input.kind, input.price, input.cost ?? null, barcode, input.color ?? null, input.icon ?? null, input.active === false ? 0 : 1, now, id],
      );
      // A model's variants carry its name and category.
      if (before.name_ar !== ar || before.name_fr !== fr || before.category_id !== input.category_id) await syncVariantNames(tx, id, now);
      if (before.price !== input.price) {
        await audit(tx, { staffId: actor.id, action: "item.price_change", entity: "item", entityId: id, before: { price: before.price }, after: { price: input.price }, now });
      }
    } else {
      await tx.execute(
        `INSERT INTO item (id, category_id, name_ar, name_fr, kind, price, cost, barcode, color, icon, active, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM item), ?, ?)`,
        [id, input.category_id, ar, fr, input.kind, input.price, input.cost ?? null, barcode, input.color ?? "#64748b", input.icon ?? "", input.active === false ? 0 : 1, now, now],
      );
    }
  });
  return id;
}

/** Items stay referenced by past sales, so "delete" is a soft delete. */
export async function deleteItem(ctx: PosContext, actor: Actor, id: string): Promise<void> {
  await requirePermission(ctx.db, actor, ACTIONS.catalogManage);
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const before = await one<Item>(tx, "SELECT * FROM item WHERE id = ?", [id]);
    assert(before, "not_found");
    await tx.execute("UPDATE item SET deleted_at = ?, active = 0, updated_at = ? WHERE id = ?", [now, now, id]);
    // Deleting a model takes its sizes and colours with it.
    await tx.execute("UPDATE item SET deleted_at = ?, active = 0, updated_at = ? WHERE id IN (SELECT item_id FROM item_variant WHERE parent_id = ?)", [now, now, id]);
    await audit(tx, { staffId: actor.id, action: "item.delete", entity: "item", entityId: id, before, now });
  });
}

export function itemName(item: { name_ar: string; name_fr: string }, lang: "ar" | "fr"): string {
  return isolateNumbers(lang === "ar" ? item.name_ar || item.name_fr : item.name_fr || item.name_ar);
}
