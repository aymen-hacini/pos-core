import { audit } from "./audit";
import type { PosContext } from "./context";
import { one, scalar } from "./db/types";
import { requirePermission, type Actor, type Role, ACTIONS } from "./permissions";
import { hashPin, isValidPin, verifyPin } from "./pin";
import { assert, isoNow, newId } from "./util";

export interface Staff {
  id: string;
  name: string;
  role: Role;
  color: string;
  language: "ar" | "fr" | null;
  active: number;
  has_pin: number;
}

const COLS = "id, name, role, color, language, active, (pin_hash IS NOT NULL) AS has_pin";

export function listStaff(ctx: PosContext, opts: { includeInactive?: boolean } = {}): Promise<Staff[]> {
  return ctx.db.select<Staff>(
    `SELECT ${COLS} FROM staff WHERE deleted_at IS NULL ${opts.includeInactive ? "" : "AND active = 1"}
     ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 WHEN 'cashier' THEN 2 ELSE 3 END, name`,
  );
}

export async function getStaff(ctx: PosContext, id: string): Promise<Staff | undefined> {
  return one<Staff>(ctx.db, `SELECT ${COLS} FROM staff WHERE id = ?`, [id]);
}

/** Staff who can log in at the PIN screen. Plain "staff" (barbers) without a PIN only get sales attributed. */
export function listLoginStaff(ctx: PosContext): Promise<Staff[]> {
  return ctx.db.select<Staff>(
    `SELECT ${COLS} FROM staff WHERE deleted_at IS NULL AND active = 1 AND pin_hash IS NOT NULL ORDER BY name`,
  );
}

export async function login(ctx: PosContext, staffId: string, pin: string): Promise<Staff> {
  const row = await one<{ pin_hash: string | null; active: number; deleted_at: string | null }>(
    ctx.db,
    "SELECT pin_hash, active, deleted_at FROM staff WHERE id = ?",
    [staffId],
  );
  assert(row && row.active === 1 && !row.deleted_at && row.pin_hash, "login_failed");
  assert(await verifyPin(pin, row.pin_hash), "login_failed");
  const s = await getStaff(ctx, staffId);
  return s!;
}

export interface StaffInput {
  name: string;
  role: Role;
  pin?: string | null;
  color?: string;
  language?: "ar" | "fr" | null;
  active?: boolean;
}

export async function createStaff(ctx: PosContext, actor: Actor, input: StaffInput): Promise<string> {
  await requirePermission(ctx.db, actor, ACTIONS.staffManage);
  assert(input.name.trim(), "name_required");
  assert(input.role !== "owner" || actor.role === "owner", "forbidden");
  if (input.pin) assert(isValidPin(input.pin), "invalid_pin");
  const id = newId();
  const now = isoNow(ctx.clock);
  const pinHash = input.pin ? await hashPin(input.pin) : null;
  await ctx.db.transaction(async (tx) => {
    await tx.execute(
      `INSERT INTO staff (id, name, role, pin_hash, color, language, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.name.trim(), input.role, pinHash, input.color ?? "#64748b", input.language ?? null, input.active === false ? 0 : 1, now, now],
    );
    await audit(tx, { staffId: actor.id, action: "staff.create", entity: "staff", entityId: id, after: { name: input.name, role: input.role }, now });
  });
  return id;
}

export async function updateStaff(ctx: PosContext, actor: Actor, id: string, input: Partial<StaffInput>): Promise<void> {
  await requirePermission(ctx.db, actor, ACTIONS.staffManage);
  const before = await getStaff(ctx, id);
  assert(before, "not_found");
  if (before.role === "owner" || input.role === "owner") assert(actor.role === "owner", "forbidden");
  if (input.pin) assert(isValidPin(input.pin), "invalid_pin");
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    if (before.role === "owner" && (input.role && input.role !== "owner" || input.active === false)) {
      const owners = await scalar(tx, "SELECT COUNT(*) FROM staff WHERE role = 'owner' AND active = 1 AND deleted_at IS NULL");
      assert(owners > 1, "last_owner");
    }
    const sets: string[] = ["updated_at = ?"];
    const params: (string | number | null)[] = [now];
    if (input.name !== undefined) { assert(input.name.trim(), "name_required"); sets.push("name = ?"); params.push(input.name.trim()); }
    if (input.role !== undefined) { sets.push("role = ?"); params.push(input.role); }
    if (input.color !== undefined) { sets.push("color = ?"); params.push(input.color); }
    if (input.language !== undefined) { sets.push("language = ?"); params.push(input.language); }
    if (input.active !== undefined) { sets.push("active = ?"); params.push(input.active ? 1 : 0); }
    if (input.pin !== undefined) { sets.push("pin_hash = ?"); params.push(input.pin ? await hashPin(input.pin) : null); }
    params.push(id);
    await tx.execute(`UPDATE staff SET ${sets.join(", ")} WHERE id = ?`, params);
    const { pin: _pin, ...logged } = input;
    await audit(tx, { staffId: actor.id, action: "staff.update", entity: "staff", entityId: id, before, after: { ...logged, pin_changed: input.pin !== undefined }, now });
  });
}

/** Staff stay referenced by past sales, so "delete" is a soft delete. */
export async function deleteStaff(ctx: PosContext, actor: Actor, id: string): Promise<void> {
  await requirePermission(ctx.db, actor, ACTIONS.staffManage);
  const before = await getStaff(ctx, id);
  assert(before, "not_found");
  assert(before.role !== "owner", "cannot_delete_owner");
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    await tx.execute("UPDATE staff SET deleted_at = ?, active = 0, updated_at = ? WHERE id = ?", [now, now, id]);
    await audit(tx, { staffId: actor.id, action: "staff.delete", entity: "staff", entityId: id, before, now });
  });
}
