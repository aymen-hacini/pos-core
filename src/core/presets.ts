/**
 * Business-type presets. At first launch the owner picks one; it decides which
 * modules are on, the default catalog, and the words the UI uses. Everything
 * can be changed later in Settings.
 */
export type BusinessType =
  | "barbershop" | "grocery" | "boutique" | "cafe" | "other"
  | "restaurant" | "icecream" | "repair" | "hardware" | "autoparts" | "bakery" | "butcher" | "phone" | "clothing" | "cosmetics";

export interface Vocabulary {
  /** i18n key suffixes: words.item.<value>, words.staff.<value>, words.customer.<value> */
  item: "service" | "product" | "article" | "item";
  staff: "barber" | "cashier" | "seller" | "waiter" | "staff" | "technician";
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
  restaurant: {
    type: "restaurant",
    modules: ["tables", "tabs", "inventory", "suppliers", "taxes"],
    vocabulary: { item: "item", staff: "waiter", customer: "customer" },
    roundingStep: 10,
    categories: [
      { name_ar: "سندويتشات", name_fr: "Sandwichs", color: "#ea580c", items: [
        { name_ar: "سندويتش شاورما", name_fr: "Sandwich chawarma", kind: "product", price: 350 },
        { name_ar: "سندويتش كباب", name_fr: "Sandwich kebab", kind: "product", price: 400 },
        { name_ar: "طاكوس", name_fr: "Tacos", kind: "product", price: 600 },
      ] },
      { name_ar: "أطباق", name_fr: "Plats", color: "#16a34a", items: [
        { name_ar: "بيتزا مارغريتا", name_fr: "Pizza margherita", kind: "product", price: 700 },
        { name_ar: "صحن مشاوي", name_fr: "Assiette grillades", kind: "product", price: 1200 },
      ] },
      { name_ar: "مشروبات", name_fr: "Boissons", color: "#2563eb", items: [
        { name_ar: "مشروب غازي", name_fr: "Soda", kind: "product", price: 100 },
        { name_ar: "ماء معدني", name_fr: "Eau minérale", kind: "product", price: 50 },
      ] },
    ],
  },
  icecream: {
    type: "icecream",
    modules: ["tabs", "inventory", "taxes"],
    vocabulary: { item: "item", staff: "seller", customer: "customer" },
    roundingStep: 10,
    categories: [
      { name_ar: "مثلجات", name_fr: "Glaces", color: "#db2777", items: [
        { name_ar: "كرة واحدة", name_fr: "1 boule", kind: "product", price: 100 },
        { name_ar: "كرتان", name_fr: "2 boules", kind: "product", price: 180 },
        { name_ar: "ثلاث كرات", name_fr: "3 boules", kind: "product", price: 250 },
      ] },
      { name_ar: "كؤوس وعصائر", name_fr: "Coupes et jus", color: "#7c3aed", items: [
        { name_ar: "كأس مثلجات", name_fr: "Coupe glacée", kind: "product", price: 450 },
        { name_ar: "ميلك شيك", name_fr: "Milk-shake", kind: "product", price: 350 },
        { name_ar: "عصير طبيعي", name_fr: "Jus frais", kind: "product", price: 250 },
      ] },
    ],
  },
  repair: {
    type: "repair",
    modules: ["services", "inventory", "suppliers", "taxes"],
    vocabulary: { item: "service", staff: "technician", customer: "client" },
    roundingStep: 50,
    categories: [
      { name_ar: "تصليح", name_fr: "Réparations", color: "#2563eb", items: [
        { name_ar: "تشخيص العطل", name_fr: "Diagnostic", kind: "service", price: 500 },
        { name_ar: "يد عاملة (ساعة)", name_fr: "Main-d'œuvre (heure)", kind: "service", price: 1500 },
      ] },
      { name_ar: "قطع الغيار", name_fr: "Pièces", color: "#ea580c", items: [] },
    ],
  },
  hardware: {
    type: "hardware",
    modules: ["inventory", "barcode", "suppliers", "taxes"],
    vocabulary: { item: "article", staff: "seller", customer: "client" },
    roundingStep: 10,
    categories: [
      { name_ar: "عدّة", name_fr: "Outillage", color: "#ea580c", items: [] },
      { name_ar: "كهرباء", name_fr: "Électricité", color: "#ca8a04", items: [] },
      { name_ar: "سباكة", name_fr: "Plomberie", color: "#2563eb", items: [] },
      { name_ar: "دهان", name_fr: "Peinture", color: "#16a34a", items: [] },
      { name_ar: "براغي ومسامير", name_fr: "Visserie", color: "#64748b", items: [] },
    ],
  },
  autoparts: {
    type: "autoparts",
    modules: ["inventory", "barcode", "suppliers", "taxes"],
    vocabulary: { item: "article", staff: "seller", customer: "client" },
    roundingStep: 10,
    categories: [
      { name_ar: "زيوت وسوائل", name_fr: "Huiles et liquides", color: "#ca8a04", items: [] },
      { name_ar: "فلاتر", name_fr: "Filtres", color: "#2563eb", items: [] },
      { name_ar: "مكابح", name_fr: "Freinage", color: "#dc2626", items: [] },
      { name_ar: "كهرباء السيارة", name_fr: "Électricité auto", color: "#7c3aed", items: [] },
      { name_ar: "دراجات نارية", name_fr: "Moto", color: "#16a34a", items: [] },
    ],
  },
  bakery: {
    type: "bakery",
    modules: ["inventory", "suppliers", "taxes"],
    vocabulary: { item: "product", staff: "seller", customer: "client" },
    roundingStep: 5,
    categories: [
      { name_ar: "خبز", name_fr: "Pains", color: "#ca8a04", items: [
        { name_ar: "خبز", name_fr: "Baguette", kind: "product", price: 15 },
        { name_ar: "خبز الدار", name_fr: "Pain maison", kind: "product", price: 40 },
        { name_ar: "مطلوع", name_fr: "Matlouh", kind: "product", price: 50 },
      ] },
      { name_ar: "حلويات", name_fr: "Pâtisseries", color: "#db2777", items: [
        { name_ar: "كرواسون", name_fr: "Croissant", kind: "product", price: 50 },
        { name_ar: "بان أو شوكولا", name_fr: "Pain au chocolat", kind: "product", price: 60 },
        { name_ar: "مقروط", name_fr: "Makrout", kind: "product", price: 40 },
      ] },
    ],
  },
  butcher: {
    type: "butcher",
    modules: ["inventory", "barcode", "suppliers", "taxes"],
    vocabulary: { item: "product", staff: "seller", customer: "client" },
    roundingStep: 10,
    categories: [
      { name_ar: "لحم الغنم", name_fr: "Agneau", color: "#dc2626", items: [] },
      { name_ar: "لحم البقر", name_fr: "Bœuf", color: "#991b1b", items: [] },
      { name_ar: "دجاج", name_fr: "Volaille", color: "#ca8a04", items: [] },
      { name_ar: "مفروم ونقانق", name_fr: "Haché et merguez", color: "#ea580c", items: [] },
    ],
  },
  phone: {
    type: "phone",
    modules: ["services", "inventory", "barcode", "suppliers", "taxes"],
    vocabulary: { item: "article", staff: "seller", customer: "client" },
    roundingStep: 50,
    categories: [
      { name_ar: "هواتف", name_fr: "Téléphones", color: "#2563eb", items: [] },
      { name_ar: "إكسسوارات", name_fr: "Accessoires", color: "#7c3aed", items: [] },
      { name_ar: "تصليح", name_fr: "Réparations", color: "#ea580c", items: [
        { name_ar: "تغيير الشاشة", name_fr: "Changement d'écran", kind: "service", price: 3000 },
        { name_ar: "تغيير البطارية", name_fr: "Changement de batterie", kind: "service", price: 1500 },
        { name_ar: "برمجة / فلاش", name_fr: "Flash / logiciel", kind: "service", price: 1000 },
      ] },
      { name_ar: "تعبئة الرصيد", name_fr: "Flexy et recharges", color: "#16a34a", items: [] },
    ],
  },
  clothing: {
    type: "clothing",
    modules: ["inventory", "barcode", "suppliers", "taxes"],
    vocabulary: { item: "article", staff: "seller", customer: "client" },
    roundingStep: 50,
    categories: [
      { name_ar: "رجال", name_fr: "Homme", color: "#2563eb", items: [] },
      { name_ar: "نساء", name_fr: "Femme", color: "#db2777", items: [] },
      { name_ar: "أطفال", name_fr: "Enfant", color: "#16a34a", items: [] },
      { name_ar: "أحذية", name_fr: "Chaussures", color: "#92400e", items: [] },
    ],
  },
  cosmetics: {
    type: "cosmetics",
    modules: ["inventory", "barcode", "suppliers", "taxes"],
    vocabulary: { item: "product", staff: "seller", customer: "client" },
    roundingStep: 10,
    categories: [
      { name_ar: "عناية بالبشرة", name_fr: "Soins de la peau", color: "#db2777", items: [] },
      { name_ar: "مكياج", name_fr: "Maquillage", color: "#be185d", items: [] },
      { name_ar: "عطور", name_fr: "Parfums", color: "#7c3aed", items: [] },
      { name_ar: "نظافة", name_fr: "Hygiène", color: "#2563eb", items: [] },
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
