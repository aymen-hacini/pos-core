import { audit } from "./audit";
import type { PosContext } from "./context";
import type { Db } from "./db/types";
import { one } from "./db/types";
import { ACTIONS, requirePermission, type Actor } from "./permissions";
import { assert, isoNow } from "./util";

/** Thumbnails are resized in the UI before saving; this is a hard ceiling. */
export const MAX_PHOTO_CHARS = 300_000;
const DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export function isValidPhoto(dataUrl: string): boolean {
  return dataUrl.length <= MAX_PHOTO_CHARS && DATA_URL.test(dataUrl);
}

/** Sets or replaces an item's photo. Pass null to remove it. */
export async function setItemPhoto(ctx: PosContext, actor: Actor, itemId: string, dataUrl: string | null): Promise<void> {
  await requirePermission(ctx.db, actor, ACTIONS.catalogManage);
  if (dataUrl !== null) assert(isValidPhoto(dataUrl), "invalid_photo");
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const item = await one<{ id: string }>(tx, "SELECT id FROM item WHERE id = ? AND deleted_at IS NULL", [itemId]);
    assert(item, "not_found");
    if (dataUrl === null) {
      const res = await tx.execute("DELETE FROM item_photo WHERE item_id = ?", [itemId]);
      if (res.changes) await audit(tx, { staffId: actor.id, action: "item.photo_remove", entity: "item", entityId: itemId, now });
      return;
    }
    await tx.execute(
      `INSERT INTO item_photo (item_id, data_url, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(item_id) DO UPDATE SET data_url = excluded.data_url, updated_at = excluded.updated_at`,
      [itemId, dataUrl, now],
    );
    await tx.execute("UPDATE item SET updated_at = ? WHERE id = ?", [now, itemId]);
  });
}

export async function getItemPhoto(db: Db, itemId: string): Promise<string | null> {
  const row = await one<{ data_url: string }>(db, "SELECT data_url FROM item_photo WHERE item_id = ?", [itemId]);
  return row?.data_url ?? null;
}

/** Every photo of a live item, keyed by item id (checkout tiles, stock list). */
export async function photoMap(db: Db): Promise<Map<string, string>> {
  const rows = await db.select<{ item_id: string; data_url: string }>(
    "SELECT p.item_id, p.data_url FROM item_photo p JOIN item i ON i.id = p.item_id WHERE i.deleted_at IS NULL",
  );
  return new Map(rows.map((r) => [r.item_id, r.data_url]));
}
