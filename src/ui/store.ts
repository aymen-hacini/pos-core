import { create } from "zustand";
import type { PosContext } from "../core/context";
import type { Cart } from "./carts";
import { enabledModuleKeys } from "../core/modules";
import { shipsModule } from "../edition";
import { can, type Action } from "../core/permissions";
import { getShop, getSetting, type Shop } from "../core/shop";
import type { Staff } from "../core/staff";
import { getOpenShift, type Shift } from "../core/shifts";
import { DEFAULT_PRINTER, type PrinterConfig } from "../printing/printer";
import { applyLanguage } from "../i18n";
import { play } from "./sound";

export type Screen = "checkout" | "sales" | "shift" | "customers" | "marketing" | "catalog" | "inventory" | "tables" | "queue" | "appointments" | "repairs" | "quotes" | "kitchen" | "preorders" | "suppliers" | "taxes" | "staff" | "reports" | "settings" | "audit" | "guide";

export interface Toast {
  id: number;
  kind: "ok" | "error";
  text: string;
}

interface PosState {
  ctx: PosContext | null;
  demo: boolean;
  shop: Shop | null;
  user: Staff | null;
  modules: Set<string>;
  shift: Shift | null;
  printer: PrinterConfig;
  backupDir: string;
  screen: Screen;
  permissions: Record<string, boolean>;
  toasts: Toast[];
  /** Set by the tables screen; the checkout opens (or creates) that table's tab. */
  pendingTable: { id: string; name: string } | null;
  /** Set by the queue: the checkout opens this cart (services, barber, customer filled in). */
  pendingCart: Cart | null;
  init(ctx: PosContext, demo: boolean): Promise<void>;
  refresh(): Promise<void>;
  refreshShift(): Promise<void>;
  login(user: Staff): Promise<void>;
  logout(): void;
  go(screen: Screen): void;
  toast(kind: Toast["kind"], text: string): void;
}

const ACTIONS_TO_CACHE: Action[] = [
  "sale.create", "sale.discount", "sale.price_override", "sale.void", "sale.refund", "sale.credit",
  "catalog.manage", "staff.manage", "customer.manage", "customer.repayment", "customer.adjust",
  "shift.open", "shift.close", "cash.move", "reports.view", "settings.manage", "audit.view",
  "services.commissions.manage", "inventory.manage", "taxes.view", "tables.manage", "appointments.manage", "suppliers.manage", "repairs.manage", "quotes.manage", "kitchen.use", "preorders.manage", "promotions.manage", "loyalty.manage",
];

export const usePos = create<PosState>((set, get) => ({
  ctx: null,
  demo: false,
  shop: null,
  user: null,
  modules: new Set(),
  shift: null,
  printer: DEFAULT_PRINTER,
  backupDir: "",
  screen: "checkout",
  permissions: {},
  toasts: [],
  pendingTable: null,
  pendingCart: null,

  async init(ctx, demo) {
    set({ ctx, demo });
    await get().refresh();
  },

  async refresh() {
    const ctx = get().ctx;
    if (!ctx) return;
    const shop = (await getShop(ctx)) ?? null;
    if (!shop) {
      set({ shop: null });
      return;
    }
    const [modules, printer, backupDir, shift] = await Promise.all([
      enabledModuleKeys(ctx.db),
      getSetting(ctx, "printer", DEFAULT_PRINTER),
      getSetting(ctx, "backup_dir", ""),
      getOpenShift(ctx),
    ]);
    // Modules this edition does not ship stay off even if the database says otherwise.
    set({ shop, modules: new Set([...modules].filter(shipsModule)), printer: { ...DEFAULT_PRINTER, ...printer }, backupDir, shift: shift ?? null });
    const user = get().user;
    applyLanguage(user?.language ?? shop.language);
  },

  async refreshShift() {
    const ctx = get().ctx;
    if (!ctx) return;
    set({ shift: (await getOpenShift(ctx)) ?? null });
  },

  async login(user) {
    const ctx = get().ctx!;
    const permissions: Record<string, boolean> = {};
    for (const a of ACTIONS_TO_CACHE) permissions[a] = await can(ctx.db, user.role, a);
    set({ user, permissions, screen: "checkout" });
    applyLanguage(user.language ?? get().shop?.language ?? "ar");
  },

  logout() {
    set({ user: null, permissions: {} });
  },

  go(screen) {
    set({ screen });
  },

  toast(kind, text) {
    if (kind === "error") play("error");
    const id = Date.now() + Math.random();
    set({ toasts: [...get().toasts, { id, kind, text }] });
    setTimeout(() => set({ toasts: get().toasts.filter((t) => t.id !== id) }), kind === "error" ? 5000 : 2500);
  },
}));

export function useCan(action: Action): boolean {
  return usePos((s) => s.user?.role === "owner" || Boolean(s.permissions[action]));
}

export function actor() {
  const u = usePos.getState().user;
  if (!u) throw new Error("not logged in");
  return { id: u.id, role: u.role };
}

export function ctx(): PosContext {
  const c = usePos.getState().ctx;
  if (!c) throw new Error("not ready");
  return c;
}
