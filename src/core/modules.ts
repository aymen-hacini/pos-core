import type { Db } from "./db/types";
import type { Role } from "./permissions";

/**
 * A vertical module (services, queue, inventory, ...) plugs into the core
 * through this manifest. It may add tables, permissions, checkout rules and
 * hooks, and report sections, but it never changes how a sale is stored.
 *
 * Screens and menu entries live next to the module in a separate UI manifest
 * (see src/ui/modules.ts) so the core stays free of React.
 */
export interface Migration {
  /** Globally unique and never renamed, e.g. "core/0001" or "services/0001". */
  id: string;
  sql: string;
}

export interface SaleHookContext {
  tx: Db;
  saleId: string;
  now: string;
}

export interface ModuleManifest {
  key: string;
  /** Module tables are created even when the module is off, so toggling is instant and safe. */
  migrations: Migration[];
  permissions?: { action: string; roles: Role[] }[];
  checkout?: {
    /** When true, every service line must name the staff member who did it. */
    requireStaffOnServiceLines?: boolean;
    /** Runs inside the sale's transaction, after lines and payments are written. */
    afterSaleSaved?(ctx: SaleHookContext): Promise<void>;
    /** Runs inside the refund's transaction; saleId is the new refund sale. */
    afterRefundSaved?(ctx: SaleHookContext & { originalSaleId: string }): Promise<void>;
    /** Runs inside the void's transaction; saleId is the sale that was just voided. */
    afterSaleVoided?(ctx: SaleHookContext & { staffId: string }): Promise<void>;
  };
}

export interface ModuleRegistry {
  all(): ModuleManifest[];
  get(key: string): ModuleManifest | undefined;
}

export function createRegistry(modules: ModuleManifest[]): ModuleRegistry {
  const byKey = new Map<string, ModuleManifest>();
  for (const m of modules) {
    if (byKey.has(m.key)) throw new Error(`duplicate module key ${m.key}`);
    byKey.set(m.key, m);
  }
  return { all: () => [...byKey.values()], get: (k) => byKey.get(k) };
}

export async function enabledModuleKeys(db: Db): Promise<Set<string>> {
  const rows = await db.select<{ module_key: string }>(
    "SELECT module_key FROM module_setting WHERE enabled = 1",
  );
  return new Set(rows.map((r) => r.module_key));
}

export async function enabledModules(db: Db, registry: ModuleRegistry): Promise<ModuleManifest[]> {
  const keys = await enabledModuleKeys(db);
  return registry.all().filter((m) => keys.has(m.key));
}

export async function setModuleEnabled(db: Db, key: string, enabled: boolean, now: string): Promise<void> {
  await db.execute(
    `INSERT INTO module_setting (module_key, enabled, config_json, updated_at) VALUES (?, ?, '{}', ?)
     ON CONFLICT(module_key) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`,
    [key, enabled ? 1 : 0, now],
  );
}
