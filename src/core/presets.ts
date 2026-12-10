/**
 * Business-type presets. At first launch the owner picks one; it decides which
 * modules are on, the default catalog, and the words the UI uses. Everything
 * can be changed later in Settings.
 */
export type BusinessType = "barbershop" | "grocery" | "boutique" | "cafe" | "other";

export interface Vocabulary {
  /** i18n key suffixes: words.item.<value>, words.staff.<value>, words.customer.<value> */
  item: "service" | "product" | "article" | "item";
  staff: "barber" | "cashier" | "seller" | "waiter" | "staff";
  customer: "client" | "customer";
}

export interface PresetCategory {
  name_ar: string;
  name_fr: string;
  color: string;
  items: { name_ar: string; name_fr: string; kind: "product" | "service"; price: number }[];
}

export interface Preset {
  type: BusinessType;
  /** Modules switched on. Keys not registered in this build are ignored. */
  modules: string[];
  vocabulary: Vocabulary;
  roundingStep: number;
  categories: PresetCategory[];
}

export const PRESETS: Record<BusinessType, Preset> = {
  barbershop: {
    type: "barbershop",
    modules: ["services", "queue", "appointments", "tabs", "inventory", "taxes"],
    vocabulary: { item: "service", staff: "barber", customer: "client" },
    roundingStep: 1,
    categories: [
      {
        name_ar: "حلاقة",
        name_fr: "Coupes",
        color: "#2563eb",
        items: [
          { name_ar: "حلاقة رجالية", name_fr: "Coupe homme", kind: "service", price: 400 },
          { name_ar: "حلاقة أطفال", name_fr: "Coupe enfant", kind: "service", price: 300 },
          { name_ar: "حلاقة بالموس", name_fr: "Coupe rasoir", kind: "service", price: 500 },
        ],
      },
      {
        name_ar: "لحية",
        name_fr: "Barbe",
        color: "#16a34a",
        items: [
          { name_ar: "تحديد اللحية", name_fr: "Taille barbe", kind: "service", price: 200 },
          { name_ar: "حلاقة + لحية", name_fr: "Coupe + barbe", kind: "service", price: 600 },
        ],
      },
      {
        name_ar: "عناية",
        name_fr: "Soins",
        color: "#9333ea",
        items: [
          { name_ar: "غسل الشعر", name_fr: "Shampoing", kind: "service", price: 150 },
          { name_ar: "قناع الوجه", name_fr: "Masque visage", kind: "service", price: 500 },
        ],
      },
      {
        name_ar: "منتجات",
        name_fr: "Produits",
        color: "#ea580c",
        items: [
          { name_ar: "جل الشعر", name_fr: "Gel coiffant", kind: "product", price: 350 },
          { name_ar: "عطر بعد الحلاقة", name_fr: "Après-rasage", kind: "product", price: 600 },
        ],
      },
    ],
  },
  grocery: {
    type: "grocery",
    modules: ["inventory", "barcode", "tabs", "suppliers", "taxes"],
    vocabulary: { item: "product", staff: "cashier", customer: "customer" },
    roundingStep: 5,
    categories: [
      { name_ar: "مواد غذائية", name_fr: "Alimentation", color: "#16a34a", items: [] },
      { name_ar: "مشروبات", name_fr: "Boissons", color: "#2563eb", items: [] },
      { name_ar: "تنظيف", name_fr: "Entretien", color: "#9333ea", items: [] },
    ],
  },
  boutique: {
    type: "boutique",
    modules: ["inventory", "barcode", "suppliers", "taxes"],
    vocabulary: { item: "article", staff: "seller", customer: "customer" },
    roundingStep: 10,
    categories: [{ name_ar: "عام", name_fr: "Général", color: "#2563eb", items: [] }],
  },
  cafe: {
    type: "cafe",
    modules: ["tables", "tabs", "inventory", "taxes"],
    vocabulary: { item: "item", staff: "waiter", customer: "customer" },
    roundingStep: 10,
    categories: [
      { name_ar: "مشروبات ساخنة", name_fr: "Boissons chaudes", color: "#92400e", items: [] },
      { name_ar: "مشروبات باردة", name_fr: "Boissons fraîches", color: "#2563eb", items: [] },
      { name_ar: "حلويات", name_fr: "Pâtisseries", color: "#db2777", items: [] },
    ],
  },
  other: {
    type: "other",
    modules: ["taxes"],
    vocabulary: { item: "item", staff: "staff", customer: "customer" },
    roundingStep: 1,
    categories: [{ name_ar: "عام", name_fr: "Général", color: "#2563eb", items: [] }],
  },
};
