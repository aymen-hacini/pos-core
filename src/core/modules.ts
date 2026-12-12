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
  /** What the till asked for (new sales only): customer, points to redeem, coupon codes. */
  input?: import("./sales").SaleInput;
}

/** A cart line as the sale will store it, for modules that compute automatic discounts. */
export interface PricedLine {
  index: number;
  itemId: string;
  categoryId: string | null;
  qty: number;
  unitPrice: number;
  /** Manual line discount typed by the cashier. */
  discount: number;
  /** Sold by weight (qty is 1, the price is for the weight). */
  weighed: boolean;
  /** The cashier changed the price or gave a discount: promotions leave the line alone. */
  manual: boolean;
}

/** A discount the till applies by itself; summed into sale.discount and listed on the receipt. */
export interface SaleAdjustment {
  source: string;
  ref: string | null;
  label: string;
  amount: number;
  /** Index of the line it is for; omitted for the whole ticket. */
  lineIndex?: number | null;
}

export interface AdjustContext {
  tx: Db;
  now: Date;
  input: import("./sales").SaleInput;
  lines: PricedLine[];
  /** Ticket total after the cashier's discount and the adjustments of modules that ran before. */
  remaining: number;
}

export interface ModuleManifest {
  key: string;
  /** Module tables are created even when the module is off, so toggling is instant and safe. */
  migrations: Migration[];
  permissions?: { action: string; roles: Role[] }[];
  checkout?: {
    /** When true, every service line must name the staff member who did it. */
    requireStaffOnServiceLines?: boolean;
    /**
     * Automatic discounts (promotions, coupons, loyalty points), computed from
     * the shop's own data inside the sale's transaction, so the till cannot be
     * told a wrong amount. Modules run in registry order.
     */
    adjustments?(ctx: AdjustContext): Promise<SaleAdjustment[]>;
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
