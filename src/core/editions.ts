/**
 * Editions: one app per kind of business, built from the same core.
 *
 * Each edition has its own name, icon, colour, installer and Windows app id (so
 * two editions on one PC keep separate data), and shows only the modules that
 * make sense for that business. The edition is chosen at build time with
 * VITE_EDITION (see scripts/edition.ts); "all" is the development build, where
 * the owner picks the type of business at first start.
 *
 * Plain data only: this file is also read by Node (scripts/edition.ts) to write
 * the Tauri config of each edition.
 */
import type { BusinessType } from "./presets";

export type EditionId =
  | "all" | "barbershop" | "grocery" | "restaurant" | "cafe" | "icecream" | "repair"
  | "hardware" | "autoparts" | "bakery" | "butcher" | "phone" | "clothing" | "cosmetics";

export interface Edition {
  id: EditionId;
  /** Product name: window title, installer, Start menu. */
  name: { fr: string; ar: string };
  /** Business type preset applied at first start (null: the owner chooses). */
  business: BusinessType | null;
  /** Modules this edition ships. Others are hidden everywhere (their tables still exist). */
  modules: string[] | "all";
  /** Accent colour of the app icon. */
  color: string;
  /** Icon glyph drawn on the app icon (an SVG path on a 24px grid). */
  glyph: string;
}

const COMMON = ["inventory", "suppliers", "taxes", "barcode", "tabs", "promotions", "loyalty"];

export const EDITIONS: Record<EditionId, Edition> = {
  all: { id: "all", name: { fr: "POS", ar: "نقطة البيع" }, business: null, modules: "all", color: "#0f766e",
    glyph: "M4 5h2l2 10h10l2-7H7.2M10 19.5a1 1 0 1 0 0 .01M17 19.5a1 1 0 1 0 0 .01" },
  barbershop: { id: "barbershop", name: { fr: "POS Coiffure", ar: "نقطة بيع الحلاقة" }, business: "barbershop",
    modules: ["services", "queue", "appointments", "tabs", "inventory", "suppliers", "taxes", "barcode", "promotions", "loyalty"], color: "#1d4ed8",
    glyph: "M6 6m-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M6 18m-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M8 7.5 20 17M8 16.5 20 7" },
  grocery: { id: "grocery", name: { fr: "POS Épicerie", ar: "نقطة بيع البقالة" }, business: "grocery", modules: [...COMMON, "expiry"], color: "#15803d",
    glyph: "M5 8h14l-1.5 11h-11zM9 8V6a3 3 0 0 1 6 0v2" },
  restaurant: { id: "restaurant", name: { fr: "POS Restaurant", ar: "نقطة بيع المطعم" }, business: "restaurant",
    modules: ["tables", "tabs", "inventory", "suppliers", "taxes", "barcode", "kitchen", "promotions", "loyalty"], color: "#c2410c",
    glyph: "M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 3c-2 0-3 2-3 6s1 4 3 4v8" },
  cafe: { id: "cafe", name: { fr: "POS Café", ar: "نقطة بيع المقهى" }, business: "cafe",
    modules: ["tables", "tabs", "inventory", "suppliers", "taxes", "barcode", "kitchen", "promotions", "loyalty"], color: "#78350f",
    glyph: "M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M12 3v3" },
  icecream: { id: "icecream", name: { fr: "POS Glacier", ar: "نقطة بيع المثلجات" }, business: "icecream",
    modules: ["tabs", "inventory", "suppliers", "taxes", "barcode", "promotions", "loyalty"], color: "#be185d",
    glyph: "M7 10a5 5 0 0 1 10 0zM7 10l5 11 5-11" },
  repair: { id: "repair", name: { fr: "POS Atelier", ar: "نقطة بيع الورشة" }, business: "repair",
    modules: ["services", "repairs", "inventory", "suppliers", "taxes", "barcode", "promotions", "loyalty"], color: "#334155",
    glyph: "M14.5 5.5a4 4 0 0 0-5 5L4 16l4 4 5.5-5.5a4 4 0 0 0 5-5l-2.5 2.5-2.5-.5-.5-2.5z" },
  hardware: { id: "hardware", name: { fr: "POS Quincaillerie", ar: "نقطة بيع الخردوات" }, business: "hardware", modules: [...COMMON, "quotes"], color: "#b45309",
    glyph: "M4 20l9-9M13 11l2-2 4 1 1-1-6-6-1 1 1 4-2 2" },
  autoparts: { id: "autoparts", name: { fr: "POS Pièces auto", ar: "نقطة بيع قطع الغيار" }, business: "autoparts", modules: [...COMMON, "quotes"], color: "#b91c1c",
    glyph: "M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" },
  bakery: { id: "bakery", name: { fr: "POS Boulangerie", ar: "نقطة بيع المخبزة" }, business: "bakery",
    modules: ["tabs", "inventory", "suppliers", "taxes", "barcode", "preorders", "promotions", "loyalty"], color: "#a16207",
    glyph: "M4 14c0-5 4-8 8-8s8 3 8 8v2H4zM8 10l1 4M12 9v5M16 10l-1 4" },
  butcher: { id: "butcher", name: { fr: "POS Boucherie", ar: "نقطة بيع القصابة" }, business: "butcher", modules: [...COMMON, "expiry"], color: "#991b1b",
    glyph: "M15 4c3 0 5 2 5 5 0 4-5 6-8 9-2 2-6 2-7-1s1-5 3-6c3-2 3-7 7-7zM16 8.5h.01" },
  phone: { id: "phone", name: { fr: "POS Téléphonie", ar: "نقطة بيع الهواتف" }, business: "phone",
    modules: ["services", "repairs", "inventory", "suppliers", "taxes", "barcode", "tabs", "promotions", "loyalty"], color: "#4338ca",
    glyph: "M7 2h10v20H7zM11 18h2" },
  clothing: { id: "clothing", name: { fr: "POS Mode", ar: "نقطة بيع الملابس" }, business: "clothing", modules: COMMON, color: "#7e22ce",
    glyph: "M8 3l4 3 4-3 5 4-3 3v11H6V10L3 7z" },
  cosmetics: { id: "cosmetics", name: { fr: "POS Beauté", ar: "نقطة بيع التجميل" }, business: "cosmetics", modules: [...COMMON, "expiry"], color: "#db2777",
    glyph: "M10 3h4v5h-4zM8 8h8v13H8zM8 13h8" },
};

export const EDITION_IDS = Object.keys(EDITIONS) as EditionId[];

/** Windows app id: separate data folder per edition. "all" keeps the original id. */
export const appIdentifier = (id: EditionId) => (id === "all" ? "dz.poscore.app" : `dz.poscore.${id}`);

export function editionAllows(e: Edition, moduleKey: string): boolean {
  return e.modules === "all" || e.modules.includes(moduleKey);
}
