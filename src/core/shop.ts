import type { PosContext } from "./context";
import { one } from "./db/types";
import { setModuleEnabled } from "./modules";
import { seedPermissions } from "./permissions";
import { hashPin, isValidPin } from "./pin";
import { variantName } from "./variants";
import { PRESETS, type BusinessType, type Vocabulary } from "./presets";
import { assert, isoNow, newId } from "./util";

export interface Shop {
  id: string;
  name: string;
  address: string;
  phone: string;
  nif: string;
  rc: string;
  business_type: BusinessType;
  language: "ar" | "fr";
  numerals: "latin" | "arabic";
  rounding_step: number;
  receipt_footer: string;
  receipt_bilingual: number;
}

export interface Device {
  id: string;
  name: string;
  code: string;
  is_primary: number;
}

export async function getShop(ctx: PosContext): Promise<Shop | undefined> {
  return one<Shop>(ctx.db, "SELECT * FROM shop LIMIT 1");
}

export async function getLocalDevice(ctx: PosContext): Promise<Device> {
  const d = ctx.deviceId
    ? await one<Device>(ctx.db, "SELECT * FROM device WHERE id = ?", [ctx.deviceId])
    : await one<Device>(ctx.db, "SELECT * FROM device WHERE is_local = 1");
  assert(d, "no_local_device", "shop is not set up");
  return d;
}

export function listDevices(ctx: PosContext): Promise<(Device & { last_seen_at: string | null })[]> {
  return ctx.db.select("SELECT id, name, code, is_primary, last_seen_at FROM device ORDER BY code");
}

/**
 * A till joining over the network gets its own row (own shift, own drawer, own
 * sale numbers: the code letter prefixes them). Codes go A (main till), B, C...
 */
export async function registerDevice(ctx: PosContext, name: string): Promise<Device> {
  const clean = name.trim().slice(0, 40);
  assert(clean, "device_name_required");
  return ctx.db.transaction(async (tx) => {
    const used = new Set((await tx.select<{ code: string }>("SELECT code FROM device")).map((r) => r.code));
    const code = [..."ABCDEFGHJKLMNPQRSTUVWXYZ"].find((c) => !used.has(c));
    assert(code, "too_many_devices");
    const now = isoNow(ctx.clock);
    const id = newId();
    await tx.execute(
      "INSERT INTO device (id, name, code, is_primary, is_local, created_at, updated_at) VALUES (?, ?, ?, 0, 0, ?, ?)",
      [id, clean, code, now, now],
    );
    return { id, name: clean, code, is_primary: 0 };
  });
}

/** Marks a till as seen (shown on the main till's network card). */
export async function touchDevice(ctx: PosContext, id: string): Promise<void> {
  await ctx.db.execute("UPDATE device SET last_seen_at = ? WHERE id = ?", [isoNow(ctx.clock), id]);
}

export function vocabularyFor(type: BusinessType): Vocabulary {
  return PRESETS[type].vocabulary;
}

export interface SetupInput {
  shopName: string;
  businessType: BusinessType;
  language: "ar" | "fr";
  ownerName: string;
  ownerPin: string;
  deviceName?: string;
  seedCatalog?: boolean;
}

/** First-launch setup. Runs once, in one transaction. */
export async function setupShop(ctx: PosContext, input: SetupInput): Promise<{ ownerId: string }> {
  assert(input.shopName.trim(), "shop_name_required");
  assert(input.ownerName.trim(), "owner_name_required");
  assert(isValidPin(input.ownerPin), "invalid_pin");
  const preset = PRESETS[input.businessType];
  assert(preset, "unknown_business_type");
  const pinHash = await hashPin(input.ownerPin);
  const now = isoNow(ctx.clock);
  const ownerId = newId();

  await ctx.db.transaction(async (tx) => {
    const existing = await one(tx, "SELECT id FROM shop LIMIT 1");
    assert(!existing, "already_set_up");
    await tx.execute(
      `INSERT INTO shop (id, name, business_type, language, rounding_step, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [newId(), input.shopName.trim(), input.businessType, input.language, preset.roundingStep, now, now],
    );
    await tx.execute(
      `INSERT INTO device (id, name, code, is_primary, is_local, created_at, updated_at)
       VALUES (?, ?, 'A', 1, 1, ?, ?)`,
      [newId(), input.deviceName?.trim() || "Caisse 1", now, now],
    );
    await tx.execute(
      `INSERT INTO staff (id, name, role, pin_hash, color, created_at, updated_at)
       VALUES (?, ?, 'owner', ?, '#0f172a', ?, ?)`,
      [ownerId, input.ownerName.trim(), pinHash, now, now],
    );
    const registered = ctx.registry.all();
    for (const m of registered) {
      await setModuleEnabled(tx, m.key, preset.modules.includes(m.key), now);
    }
    await seedPermissions(tx, registered);

    if (input.seedCatalog !== false) {
      let catOrder = 0;
      const itemIds = new Map<string, string>();
      for (const c of preset.categories) {
        const catId = newId();
        await tx.execute(
          `INSERT INTO category (id, name_ar, name_fr, sort_order, color, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [catId, c.name_ar, c.name_fr, catOrder++, c.color, now, now],
        );
        if (preset.kitchen?.includes(c.name_fr)) await tx.execute("INSERT INTO kitchen_category (category_id) VALUES (?)", [catId]);
        let itemOrder = 0;
        for (const it of c.items) {
          await tx.execute(
            `INSERT INTO item (id, category_id, name_ar, name_fr, kind, price, color, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [itemIds.set(it.name_fr, newId()).get(it.name_fr)!, catId, it.name_ar, it.name_fr, it.kind, it.price, c.color, itemOrder++, now, now],
          );
        }
      }
      for (const v of preset.variants ?? []) {
        const parentId = itemIds.get(v.item);
        if (!parentId) continue;
        const parent = preset.categories.flatMap((c) => c.items.map((i) => ({ ...i, color: c.color }))).find((i) => i.name_fr === v.item)!;
        const colors = v.colors.length ? v.colors : [{ ar: "", fr: "" }];
        let pos = 0;
        for (const size of v.sizes) {
          for (const c of colors) {
            const id = newId();
            // Colours have an Arabic and a French name; the variant row keeps the shop's language.
            const color = input.language === "ar" ? c.ar : c.fr;
            await tx.execute(
              `INSERT INTO item (id, category_id, name_ar, name_fr, kind, price, color, sort_order, created_at, updated_at)
               SELECT ?, category_id, ?, ?, 'product', price, color, 0, ?, ? FROM item WHERE id = ?`,
              [id, variantName(parent.name_ar, size, c.ar), variantName(parent.name_fr, size, c.fr), now, now, parentId],
            );
            await tx.execute("INSERT INTO item_variant (item_id, parent_id, size, color, position) VALUES (?, ?, ?, ?, ?)", [id, parentId, size, color, pos++]);
          }
        }
      }
      for (const r of preset.serials ?? []) {
        const itemId = itemIds.get(r.item);
        if (itemId) await tx.execute("INSERT INTO item_serial_rule (item_id, warranty_months, updated_at) VALUES (?, ?, ?)", [itemId, r.months, now]);
      }
      let groupOrder = 0;
      for (const g of preset.optionGroups ?? []) {
        const groupId = newId();
        await tx.execute(
          `INSERT INTO option_group (id, name_ar, name_fr, min_select, max_select, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [groupId, g.name_ar, g.name_fr, g.min, g.max, groupOrder++, now, now],
        );
        let pos = 0;
        for (const c of g.choices) {
          await tx.execute("INSERT INTO option_choice (id, group_id, name_ar, name_fr, price, position) VALUES (?, ?, ?, ?, ?, ?)", [newId(), groupId, c.name_ar, c.name_fr, c.price, pos++]);
        }
        for (const name of g.items) {
          const itemId = itemIds.get(name);
          if (itemId) await tx.execute("INSERT INTO item_option_group (item_id, group_id, position) VALUES (?, ?, ?)", [itemId, groupId, groupOrder]);
        }
      }
    }
  });
  return { ownerId };
}

export type ShopPatch = Partial<
  Pick<Shop, "name" | "address" | "phone" | "nif" | "rc" | "language" | "numerals" | "rounding_step" | "receipt_footer" | "receipt_bilingual">
>;

export async function updateShop(ctx: PosContext, patch: ShopPatch): Promise<void> {
  const allowed = ["name", "address", "phone", "nif", "rc", "language", "numerals", "rounding_step", "receipt_footer", "receipt_bilingual"] as const;
  const sets: string[] = [];
  const params: (string | number)[] = [];
  for (const k of allowed) {
    const v = patch[k];
    if (v !== undefined) {
      sets.push(`${k} = ?`);
      params.push(v);
    }
  }
  if (!sets.length) return;
  sets.push("updated_at = ?");
  params.push(isoNow(ctx.clock));
  await ctx.db.execute(`UPDATE shop SET ${sets.join(", ")}`, params);
}

export async function getSetting<T>(ctx: PosContext, key: string, fallback: T): Promise<T> {
  const row = await one<{ value_json: string }>(ctx.db, "SELECT value_json FROM app_setting WHERE key = ?", [key]);
  return row ? (JSON.parse(row.value_json) as T) : fallback;
}

export async function setSetting(ctx: PosContext, key: string, value: unknown): Promise<void> {
  await ctx.db.execute(
    `INSERT INTO app_setting (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    [key, JSON.stringify(value), isoNow(ctx.clock)],
  );
}
