import type { Db } from "./db/types";
import type { ModuleManifest } from "./modules";
import { PosError } from "./util";

export type Role = "owner" | "manager" | "cashier" | "staff";
export const ROLES: Role[] = ["owner", "manager", "cashier", "staff"];

export const ACTIONS = {
  saleCreate: "sale.create",
  saleDiscount: "sale.discount",
  salePriceOverride: "sale.price_override",
  saleVoid: "sale.void",
  saleRefund: "sale.refund",
  saleCredit: "sale.credit",
  catalogManage: "catalog.manage",
  staffManage: "staff.manage",
  customerManage: "customer.manage",
  customerRepayment: "customer.repayment",
  customerAdjust: "customer.adjust",
  shiftOpen: "shift.open",
  shiftClose: "shift.close",
  cashMove: "cash.move",
  reportsView: "reports.view",
  settingsManage: "settings.manage",
  auditView: "audit.view",
} as const;
export type Action = (typeof ACTIONS)[keyof typeof ACTIONS] | (string & {});

/** Default matrix. Owner can always do everything (enforced in code, not data). */
const DEFAULTS: Record<string, Role[]> = {
  "sale.create": ["manager", "cashier"],
  "sale.discount": ["manager"],
  "sale.price_override": ["manager"],
  "sale.void": ["manager"],
  "sale.refund": ["manager"],
  "sale.credit": ["manager", "cashier"],
  "catalog.manage": ["manager"],
  "staff.manage": [],
  "customer.manage": ["manager", "cashier"],
  "customer.repayment": ["manager", "cashier"],
  "customer.adjust": ["manager"],
  "shift.open": ["manager", "cashier"],
  "shift.close": ["manager", "cashier"],
  "cash.move": ["manager", "cashier"],
  "reports.view": ["manager"],
  "settings.manage": [],
  "audit.view": ["manager"],
};

export async function seedPermissions(db: Db, modules: ModuleManifest[]): Promise<void> {
  const matrix: Record<string, Role[]> = { ...DEFAULTS };
  for (const m of modules) for (const p of m.permissions ?? []) matrix[p.action] = p.roles;
  for (const [action, roles] of Object.entries(matrix)) {
    for (const role of ROLES) {
      if (role === "owner") continue;
      await db.execute(
        "INSERT OR IGNORE INTO permission (role, action, allowed) VALUES (?, ?, ?)",
        [role, action, roles.includes(role) ? 1 : 0],
      );
    }
  }
}

export async function can(db: Db, role: Role, action: Action): Promise<boolean> {
  if (role === "owner") return true;
  const rows = await db.select<{ allowed: number }>(
    "SELECT allowed FROM permission WHERE role = ? AND action = ?",
    [role, action],
  );
  return rows[0]?.allowed === 1;
}

export interface Actor {
  id: string;
  role: Role;
}

export async function requirePermission(db: Db, actor: Actor, action: Action): Promise<void> {
  if (!(await can(db, actor.role, action))) {
    throw new PosError("forbidden", `role ${actor.role} cannot ${action}`, { action });
  }
}

export async function setPermission(db: Db, role: Role, action: Action, allowed: boolean): Promise<void> {
  if (role === "owner") throw new PosError("owner_permissions_fixed");
  await db.execute(
    `INSERT INTO permission (role, action, allowed) VALUES (?, ?, ?)
     ON CONFLICT(role, action) DO UPDATE SET allowed = excluded.allowed`,
    [role, action, allowed ? 1 : 0],
  );
}
