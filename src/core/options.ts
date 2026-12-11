/**
 * Options and extras: sizes, sauces, toppings, "without onions", ice cream
 * flavours, sugar for a coffee. A group (Size) holds choices (Small, Large +50 DA);
 * an item is linked to the groups the cashier is asked about when it is added.
 * A group says how many choices to pick: min 1 max 1 = pick exactly one (a size),
 * min 0 max 0 = any number (extras).
 */
import { audit } from "./audit";
import type { PosContext } from "./context";
import type { Db } from "./db/types";
import { one } from "./db/types";
import { ACTIONS, requirePermission, type Actor } from "./permissions";
import { assert, assertInt, isoNow, newId } from "./util";

export interface OptionChoice {
  id: string;
  group_id: string;
  name_ar: string;
  name_fr: string;
  price: number;
  position: number;
}

export interface OptionGroup {
  id: string;
  name_ar: string;
  name_fr: string;
  min_select: number;
  max_select: number;
  position: number;
  choices: OptionChoice[];
}

export interface OptionGroupInput {
  id?: string;
  name_ar: string;
  name_fr: string;
  min_select: number;
  max_select: number;
  /** The whole list of choices: ones without an id are added, missing ones removed. */
  choices: { id?: string; name_ar: string; name_fr: string; price: number }[];
}

/** A chosen option as saved on a sale line. */
export interface LineOption {
  group: string;
  name: string;
  price: number;
}

const MAX_CHOICES = 60;

export async function listOptionGroups(ctx: PosContext): Promise<OptionGroup[]> {
  return loadGroups(ctx.db, "SELECT * FROM option_group WHERE deleted_at IS NULL ORDER BY position, created_at", []);
}

async function loadGroups(db: Db, sql: string, params: string[]): Promise<OptionGroup[]> {
  const groups = await db.select<Omit<OptionGroup, "choices">>(sql, params);
  if (groups.length === 0) return [];
  const ids = groups.map((g) => g.id);
  const choices = await db.select<OptionChoice>(
    `SELECT id, group_id, name_ar, name_fr, price, position FROM option_choice
     WHERE deleted_at IS NULL AND group_id IN (${ids.map(() => "?").join(",")}) ORDER BY position`,
    ids,
  );
  return groups.map((g) => ({
    id: g.id, name_ar: g.name_ar, name_fr: g.name_fr, min_select: g.min_select, max_select: g.max_select, position: g.position,
    choices: choices.filter((c) => c.group_id === g.id),
  }));
}

/** Groups asked for one item, in the item's order. */
export function itemOptionGroups(db: Db, itemId: string): Promise<OptionGroup[]> {
  return loadGroups(
    db,
    `SELECT g.* FROM item_option_group l JOIN option_group g ON g.id = l.group_id
     WHERE l.item_id = ? AND g.deleted_at IS NULL ORDER BY l.position, g.position`,
    [itemId],
  );
}

/** item id -> its group ids, for the checkout (which items open the options dialog). */
export async function itemOptionsMap(ctx: PosContext): Promise<Map<string, string[]>> {
  const rows = await ctx.db.select<{ item_id: string; group_id: string }>(
    `SELECT l.item_id, l.group_id FROM item_option_group l JOIN option_group g ON g.id = l.group_id
     WHERE g.deleted_at IS NULL ORDER BY l.position, g.position`,
  );
  const map = new Map<string, string[]>();
  for (const r of rows) map.set(r.item_id, [...(map.get(r.item_id) ?? []), r.group_id]);
  return map;
}

export async function saveOptionGroup(ctx: PosContext, actor: Actor, input: OptionGroupInput): Promise<string> {
  await requirePermission(ctx.db, actor, ACTIONS.catalogManage);
  const ar = input.name_ar.trim() || input.name_fr.trim();
  const fr = input.name_fr.trim() || input.name_ar.trim();
  assert(ar, "name_required");
  assertInt(input.min_select, "invalid_option_limits");
  assertInt(input.max_select, "invalid_option_limits");
  assert(input.min_select >= 0 && input.max_select >= 0, "invalid_option_limits");
  assert(input.max_select === 0 || input.max_select >= input.min_select, "invalid_option_limits");
  const choices = input.choices.filter((c) => c.name_ar.trim() || c.name_fr.trim());
  assert(choices.length > 0, "option_choices_required");
  assert(choices.length <= MAX_CHOICES, "too_many_choices");
  assert(input.min_select <= choices.length, "invalid_option_limits");
  for (const c of choices) { assertInt(c.price); assert(c.price >= 0, "invalid_amount"); }
  const now = isoNow(ctx.clock);
  const id = input.id ?? newId();
  await ctx.db.transaction(async (tx) => {
    if (input.id) {
      const before = await one(tx, "SELECT id FROM option_group WHERE id = ? AND deleted_at IS NULL", [id]);
      assert(before, "not_found");
      await tx.execute("UPDATE option_group SET name_ar = ?, name_fr = ?, min_select = ?, max_select = ?, updated_at = ? WHERE id = ?", [ar, fr, input.min_select, input.max_select, now, id]);
    } else {
      await tx.execute(
        `INSERT INTO option_group (id, name_ar, name_fr, min_select, max_select, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM option_group), ?, ?)`,
        [id, ar, fr, input.min_select, input.max_select, now, now],
      );
    }
    const existing = await tx.select<{ id: string }>("SELECT id FROM option_choice WHERE group_id = ? AND deleted_at IS NULL", [id]);
    const keep = new Set(choices.map((c) => c.id).filter(Boolean));
    for (const e of existing) if (!keep.has(e.id)) await tx.execute("UPDATE option_choice SET deleted_at = ? WHERE id = ?", [now, e.id]);
    let pos = 0;
    for (const c of choices) {
      const cAr = c.name_ar.trim() || c.name_fr.trim();
      const cFr = c.name_fr.trim() || c.name_ar.trim();
      if (c.id && existing.some((e) => e.id === c.id)) {
        await tx.execute("UPDATE option_choice SET name_ar = ?, name_fr = ?, price = ?, position = ? WHERE id = ?", [cAr, cFr, c.price, pos++, c.id]);
      } else {
        await tx.execute("INSERT INTO option_choice (id, group_id, name_ar, name_fr, price, position) VALUES (?, ?, ?, ?, ?, ?)", [newId(), id, cAr, cFr, c.price, pos++]);
      }
    }
    await audit(tx, { staffId: actor.id, action: input.id ? "options.update" : "options.create", entity: "option_group", entityId: id, after: { name: fr, choices: choices.length }, now });
  });
  return id;
}

/** Soft delete: past sales keep their snapshots; items stop asking for the group. */
export async function deleteOptionGroup(ctx: PosContext, actor: Actor, id: string): Promise<void> {
  await requirePermission(ctx.db, actor, ACTIONS.catalogManage);
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    await tx.execute("DELETE FROM item_option_group WHERE group_id = ?", [id]);
    await tx.execute("UPDATE option_group SET deleted_at = ?, updated_at = ? WHERE id = ?", [now, now, id]);
    await audit(tx, { staffId: actor.id, action: "options.delete", entity: "option_group", entityId: id, now });
  });
}

/** Sets which groups an item asks for, in that order. */
export async function setItemOptionGroups(ctx: PosContext, actor: Actor, itemId: string, groupIds: string[]): Promise<void> {
  await requirePermission(ctx.db, actor, ACTIONS.catalogManage);
  await ctx.db.transaction(async (tx) => {
    const weighed = await one(tx, "SELECT item_id FROM item_weight WHERE item_id = ?", [itemId]);
    assert(!weighed || groupIds.length === 0, "options_not_for_weighed");
    await tx.execute("DELETE FROM item_option_group WHERE item_id = ?", [itemId]);
    let pos = 0;
    for (const g of new Set(groupIds)) {
      const ok = await one(tx, "SELECT id FROM option_group WHERE id = ? AND deleted_at IS NULL", [g]);
      assert(ok, "not_found");
      await tx.execute("INSERT INTO item_option_group (item_id, group_id, position) VALUES (?, ?, ?)", [itemId, g, pos++]);
    }
  });
}

function bilingual(ar: string, fr: string): string {
  return ar && fr && ar !== fr ? `${fr} | ${ar}` : fr || ar;
}

/**
 * Checks the choices picked for an item against its groups (each choice
 * belongs to one of the item's groups, each group's min and max hold) and
 * returns the options to save and the extra price.
 */
export async function resolveOptions(db: Db, itemId: string, choiceIds: string[]): Promise<{ options: LineOption[]; extra: number; ids: string[] }> {
  const groups = await itemOptionGroups(db, itemId);
  assert(choiceIds.length === 0 || groups.length > 0, "options_not_for_item", undefined, { itemId });
  assert(new Set(choiceIds).size === choiceIds.length, "invalid_options");
  const options: LineOption[] = [];
  const ids: string[] = [];
  let extra = 0;
  for (const g of groups) {
    const picked = g.choices.filter((c) => choiceIds.includes(c.id));
    assert(picked.length >= g.min_select, "options_required", undefined, { itemId, group: g.name_fr });
    assert(g.max_select === 0 || picked.length <= g.max_select, "too_many_options", undefined, { itemId, group: g.name_fr });
    for (const c of picked) {
      options.push({ group: bilingual(g.name_ar, g.name_fr), name: bilingual(c.name_ar, c.name_fr), price: c.price });
      ids.push(c.id);
      extra += c.price;
    }
  }
  assert(ids.length === choiceIds.length, "invalid_options", undefined, { itemId });
  return { options, extra, ids };
}

/** Options of many sale lines at once (a refund line shows its original line's options). */
export async function lineOptions(db: Db, lineIds: string[]): Promise<Map<string, LineOption[]>> {
  const map = new Map<string, LineOption[]>();
  if (lineIds.length === 0) return map;
  const rows = await db.select<{ line_id: string; group_snapshot: string; name_snapshot: string; price: number }>(
    `SELECT line_id, group_snapshot, name_snapshot, price FROM sale_line_option
     WHERE line_id IN (${lineIds.map(() => "?").join(",")}) ORDER BY position`,
    lineIds,
  );
  for (const r of rows) map.set(r.line_id, [...(map.get(r.line_id) ?? []), { group: r.group_snapshot, name: r.name_snapshot, price: r.price }]);
  return map;
}

/** The name in one language from a "fr | ar" snapshot. */
export function optionName(snapshot: string, lang: "ar" | "fr"): string {
  const [fr, ar] = snapshot.split(" | ");
  return (lang === "ar" ? ar ?? fr : fr) ?? snapshot;
}
