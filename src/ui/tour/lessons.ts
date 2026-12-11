import type { Screen } from "../store";

/**
 * Guided lessons. Each step moves an animated cursor to an element marked
 * with data-tour="<target>" and shows a short caption. Steps marked `click`
 * press the element (only buttons that open a panel or switch screens, never
 * one that saves something). The cart is set aside during a lesson and put
 * back after, so lessons never change real data.
 *
 * Captions live in i18n under tour.lessons.<id>.<step key>.
 */
export interface Step {
  key: string;
  screen?: Screen;
  target?: string;
  /** Press the target after pointing at it. */
  click?: boolean;
  /** Skip when the target is not on screen (e.g. no sales yet). */
  optional?: boolean;
}

export interface Lesson {
  id: string;
  icon: string;
  needsShift?: boolean;
  /** Shown only when one of these modules is on. */
  needsModule?: string | string[];
  steps: Step[];
}

export const LESSONS: Lesson[] = [
  {
    id: "sale",
    icon: "checkout",
    needsShift: true,
    steps: [
      { key: "staff", screen: "checkout", target: "staff-bar", optional: true },
      { key: "staffPick", target: "staff-chip-0", click: true, optional: true },
      { key: "add", target: "tile-0", click: true },
      { key: "addMore", target: "tile-1", click: true },
      { key: "cart", target: "cart" },
      { key: "qty", target: "line-qty" },
      { key: "pay", target: "pay", click: true },
      { key: "quick", target: "quick-cash" },
      { key: "given", target: "given" },
      { key: "confirm", target: "confirm-pay" },
    ],
  },
  {
    id: "discount",
    icon: "checkout",
    needsShift: true,
    steps: [
      { key: "add", screen: "checkout", target: "tile-0", click: true },
      { key: "line", target: "line-edit", click: true },
      { key: "price", target: "line-price" },
      { key: "lineDiscount", target: "line-discount" },
      { key: "cartDiscount", target: "cart-discount" },
    ],
  },
  {
    id: "split",
    icon: "checkout",
    needsShift: true,
    steps: [
      { key: "add", screen: "checkout", target: "tile-0", click: true },
      { key: "pay", target: "pay", click: true },
      { key: "methods", target: "pay-methods" },
      { key: "partial", target: "given" },
      { key: "list", target: "pay-due" },
    ],
  },
  {
    id: "credit",
    icon: "customers",
    needsShift: true,
    steps: [
      { key: "customer", screen: "checkout", target: "customer", click: true },
      { key: "search", target: "customer-search" },
      { key: "create", target: "customer-new" },
      { key: "close", target: "modal-close", click: true },
      { key: "method", target: "pay" },
    ],
  },
  {
    id: "hold",
    icon: "checkout",
    needsShift: true,
    steps: [
      { key: "add", screen: "checkout", target: "tile-0", click: true },
      { key: "hold", target: "hold" },
      { key: "recall", target: "held" },
    ],
  },
  {
    id: "tabs",
    icon: "checkout",
    needsShift: true,
    needsModule: ["tabs", "tables"],
    steps: [
      { key: "strip", screen: "checkout", target: "cart-tabs" },
      { key: "add", target: "tile-0", click: true },
      { key: "new", target: "cart-tab-new", click: true },
      { key: "second", target: "tile-1", click: true },
      { key: "switch", target: "cart-tab-0", click: true },
      { key: "pay", target: "pay" },
    ],
  },
  {
    id: "queue",
    icon: "queue",
    needsModule: "queue",
    steps: [
      { key: "add", screen: "queue", target: "queue-add" },
      { key: "waiting", target: "queue-waiting" },
      { key: "staff", target: "queue-staff" },
      { key: "appointments", target: "queue-appointments", optional: true },
    ],
  },
  {
    id: "appointments",
    icon: "appointments",
    needsModule: "appointments",
    steps: [
      { key: "day", screen: "appointments", target: "appt-day" },
      { key: "grid", target: "appt-grid" },
      { key: "add", target: "appt-add" },
    ],
  },
  {
    id: "tables",
    icon: "tables",
    needsModule: "tables",
    steps: [
      { key: "counts", screen: "tables", target: "table-counts" },
      { key: "grid", target: "table-grid", optional: true },
      { key: "add", target: "table-add", optional: true },
      { key: "chip", screen: "checkout", target: "table-chip", optional: true },
    ],
  },
  {
    id: "barcode",
    icon: "barcode",
    needsModule: "barcode",
    steps: [
      { key: "scanAdd", screen: "catalog", target: "scan-add", click: true },
      { key: "scanBox", target: "scan-box" },
      { key: "close", target: "modal-close", click: true },
      { key: "sell", screen: "checkout", target: "search", optional: true },
      { key: "stock", screen: "inventory", target: "inventory-scan", optional: true },
    ],
  },
  {
    id: "voidRefund",
    icon: "sales",
    steps: [
      { key: "list", screen: "sales", target: "sales-table" },
      { key: "filter", target: "sales-dates" },
      { key: "open", target: "sale-row-0", optional: true },
      { key: "rules", target: "sales-table" },
    ],
  },
  {
    id: "shift",
    icon: "shift",
    steps: [
      { key: "open", screen: "shift", target: "open-shift", optional: true },
      { key: "moves", target: "cash-moves", optional: true },
      { key: "close", target: "close-shift", optional: true },
      { key: "history", target: "shift-history" },
    ],
  },
  {
    id: "customers",
    icon: "customers",
    steps: [
      { key: "list", screen: "customers", target: "customers-table" },
      { key: "debt", target: "debt-filter" },
      { key: "new", target: "customer-add" },
    ],
  },
  {
    id: "catalog",
    icon: "catalog",
    steps: [
      { key: "cats", screen: "catalog", target: "categories" },
      { key: "items", target: "items-table" },
      { key: "new", target: "item-add" },
    ],
  },
  {
    id: "suppliers",
    icon: "suppliers",
    needsModule: "suppliers",
    steps: [
      { key: "list", screen: "suppliers", target: "suppliers-table" },
      { key: "new", target: "supplier-add", optional: true },
    ],
  },
  {
    id: "weight",
    icon: "inventory",
    steps: [
      { key: "new", screen: "catalog", target: "item-add", click: true },
      { key: "weighed", target: "weighed-field", optional: true },
      { key: "close", target: "modal-close", click: true },
      { key: "sell", screen: "checkout", target: "search" },
      { key: "scale", screen: "settings", target: "settings-scale", optional: true },
    ],
  },
  {
    id: "preorders",
    icon: "preorders",
    needsModule: "preorders",
    needsShift: true,
    steps: [
      { key: "add", screen: "preorders", target: "preorder-add", click: true },
      { key: "form", target: "preorder-form" },
      { key: "close", target: "modal-close", click: true },
      { key: "production", target: "production" },
    ],
  },
  {
    id: "kitchen",
    icon: "kitchen",
    needsModule: "kitchen",
    steps: [
      { key: "send", screen: "checkout", target: "send-kitchen" },
      { key: "board", screen: "kitchen", target: "kitchen-board" },
    ],
  },
  {
    id: "quotes",
    icon: "quotes",
    needsModule: "quotes",
    steps: [
      { key: "cart", screen: "checkout", target: "save-quote" },
      { key: "list", screen: "quotes", target: "quote-list" },
    ],
  },
  {
    id: "expiry",
    icon: "expiry",
    needsModule: "expiry",
    steps: [
      { key: "tab", screen: "inventory", target: "expiry-tab", click: true },
      { key: "list", target: "expiry-list" },
    ],
  },
  {
    id: "repairs",
    icon: "repairs",
    needsModule: "repairs",
    needsShift: true,
    steps: [
      { key: "add", screen: "repairs", target: "repair-add", click: true },
      { key: "form", target: "repair-form" },
      { key: "close", target: "modal-close", click: true },
      { key: "board", target: "repair-board" },
    ],
  },
  {
    id: "serials",
    icon: "barcode",
    steps: [
      { key: "new", screen: "catalog", target: "item-add", click: true },
      { key: "field", target: "serial-field", optional: true },
      { key: "close", target: "modal-close", click: true },
      { key: "sell", screen: "checkout", target: "search" },
      { key: "check", screen: "sales", target: "warranty-open" },
    ],
  },
  {
    id: "variants",
    icon: "catalog",
    steps: [
      { key: "new", screen: "catalog", target: "item-add", click: true },
      { key: "field", target: "variants-field", optional: true },
      { key: "close", target: "modal-close", click: true },
      { key: "sell", screen: "checkout", target: "search" },
    ],
  },
  {
    id: "options",
    icon: "options",
    steps: [
      { key: "open", screen: "catalog", target: "options-open", click: true },
      { key: "groups", target: "option-groups" },
      { key: "close", target: "modal-close", click: true },
      { key: "new", target: "item-add", click: true },
      { key: "assign", target: "item-options", optional: true },
      { key: "closeItem", target: "modal-close", click: true },
      { key: "sell", screen: "checkout", target: "search" },
    ],
  },
  {
    id: "photos",
    icon: "photo",
    steps: [
      { key: "new", screen: "catalog", target: "item-add", click: true },
      { key: "photo", target: "photo-picker" },
      { key: "barcode", target: "barcode-field", optional: true },
      { key: "close", target: "modal-close", click: true },
      { key: "tiles", screen: "checkout", target: "tile-0", optional: true },
    ],
  },
  {
    id: "staff",
    icon: "staff",
    steps: [
      { key: "list", screen: "staff", target: "staff-table" },
      { key: "new", target: "staff-add" },
      { key: "commissions", target: "commissions", optional: true },
      { key: "permissions", target: "permissions", optional: true },
    ],
  },
  {
    id: "reports",
    icon: "reports",
    steps: [
      { key: "range", screen: "reports", target: "report-range" },
      { key: "numbers", target: "report-stats" },
      { key: "export", target: "report-export" },
    ],
  },
  {
    id: "settings",
    icon: "settings",
    steps: [
      { key: "shop", screen: "settings", target: "settings-shop" },
      { key: "printer", target: "settings-printer" },
      { key: "test", target: "test-print" },
      { key: "backup", target: "settings-backup" },
      { key: "network", target: "settings-network" },
    ],
  },
  {
    id: "cloud",
    icon: "cloud",
    steps: [
      { key: "card", screen: "settings", target: "settings-cloud" },
      { key: "licence", target: "settings-cloud" },
    ],
  },
  {
    id: "shortcuts",
    icon: "keyboard",
    steps: [
      { key: "open", target: "nav-shortcuts", click: true },
      { key: "read", target: "shortcut-sheet" },
      { key: "sound", target: "nav-sound" },
    ],
  },
];

/** True when the lesson's module (if any) is on. */
export function lessonAvailable(l: Lesson, modules: Set<string>): boolean {
  if (!l.needsModule) return true;
  return (Array.isArray(l.needsModule) ? l.needsModule : [l.needsModule]).some((m) => modules.has(m));
}
