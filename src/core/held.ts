import type { PosContext } from "./context";
import { isoNow, newId } from "./util";

/** A parked cart (customer stepped out, waiting for a second service). */
export interface HeldCart<T = unknown> {
  id: string;
  label: string;
  payload: T;
  staff_id: string | null;
  created_at: string;
}

export async function holdCart<T>(ctx: PosContext, label: string, payload: T, staffId: string | null): Promise<string> {
  const id = newId();
  await ctx.db.execute(
    "INSERT INTO held_cart (id, label, payload_json, staff_id, created_at) VALUES (?, ?, ?, ?, ?)",
    [id, label, JSON.stringify(payload), staffId, isoNow(ctx.clock)],
  );
  return id;
}

export async function listHeldCarts<T>(ctx: PosContext): Promise<HeldCart<T>[]> {
  const rows = await ctx.db.select<{ id: string; label: string; payload_json: string; staff_id: string | null; created_at: string }>(
    "SELECT * FROM held_cart ORDER BY created_at",
  );
  return rows.map((r) => ({ id: r.id, label: r.label, payload: JSON.parse(r.payload_json) as T, staff_id: r.staff_id, created_at: r.created_at }));
}

/** Takes a held cart back (removes it from the list). */
export async function recallCart<T>(ctx: PosContext, id: string): Promise<HeldCart<T> | undefined> {
  return ctx.db.transaction(async (tx) => {
    const rows = await tx.select<{ id: string; label: string; payload_json: string; staff_id: string | null; created_at: string }>(
      "SELECT * FROM held_cart WHERE id = ?",
      [id],
    );
    const r = rows[0];
    if (!r) return undefined;
    await tx.execute("DELETE FROM held_cart WHERE id = ?", [id]);
    return { id: r.id, label: r.label, payload: JSON.parse(r.payload_json) as T, staff_id: r.staff_id, created_at: r.created_at };
  });
}
