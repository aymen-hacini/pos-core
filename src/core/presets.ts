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

/** A starter options group, linked to the preset's items by their French name. */
export interface PresetOptionGroup {
  name_ar: string;
  name_fr: string;
  min: number;
  /** 0 = no limit. */
  max: number;
  choices: { name_ar: string; name_fr: string; price: number }[];
  items: string[];
}

export interface Preset {
  type: BusinessType;
  /** Modules switched on. Keys not registered in this build are ignored. */
  modules: string[];
  vocabulary: Vocabulary;
  roundingStep: number;
  categories: PresetCategory[];
  optionGroups?: PresetOptionGroup[];
  /** Starter sizes and colours, by the model's French name. */
  variants?: { item: string; sizes: string[]; colors: { ar: string; fr: string }[] }[];
  /** Items sold with a serial number / IMEI, and their warranty in months. */
  serials?: { item: string; months: number }[];
  /** Categories (French name) whose items are sent to the kitchen. */
  kitchen?: string[];
}

const SAUCES: PresetOptionGroup["choices"] = [
  { name_ar: "مايونيز", name_fr: "Mayonnaise", price: 0 },
  { name_ar: "كاتشب", name_fr: "Ketchup", price: 0 },
  { name_ar: "هريسة", name_fr: "Harissa", price: 0 },
  { name_ar: "صلصة جزائرية", name_fr: "Algérienne", price: 0 },
  { name_ar: "صلصة ساموراي", name_fr: "Samouraï", price: 0 },
  { name_ar: "صلصة بيغي", name_fr: "Biggy", price: 0 },
];

export const PRESETS: Record<BusinessType, Preset> = {
  barbershop: {
    type: "barbershop",
    modules: ["services", "queue", "appointments", "tabs", "inventory", "taxes", "promotions", "loyalty"],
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
    modules: ["inventory", "barcode", "tabs", "suppliers", "taxes", "expiry", "promotions", "loyalty"],
    vocabulary: { item: "product", staff: "cashier", customer: "customer" },
    roundingStep: 5,
    categories: [
      { name_ar: "مواد غذائية", name_fr: "Alimentation", color: "#16a34a", items: [
        { name_ar: "حليب (كيس)", name_fr: "Lait (sachet)", kind: "product", price: 25 },
        { name_ar: "ياغورت", name_fr: "Yaourt", kind: "product", price: 30 },
        { name_ar: "جبن", name_fr: "Fromage portions", kind: "product", price: 180 },
        { name_ar: "سكر 1 كغ", name_fr: "Sucre 1 kg", kind: "product", price: 95 },
        { name_ar: "زيت 5 ل", name_fr: "Huile 5 L", kind: "product", price: 650 },
        { name_ar: "قهوة 250 غ", name_fr: "Café 250 g", kind: "product", price: 300 },
      ] },
      { name_ar: "مشروبات", name_fr: "Boissons", color: "#2563eb", items: [
        { name_ar: "ماء 1.5 ل", name_fr: "Eau 1,5 L", kind: "product", price: 40 },
        { name_ar: "مشروب غازي 1 ل", name_fr: "Soda 1 L", kind: "product", price: 120 },
        { name_ar: "عصير 1 ل", name_fr: "Jus 1 L", kind: "product", price: 150 },
      ] },
      { name_ar: "تنظيف", name_fr: "Entretien", color: "#9333ea", items: [
        { name_ar: "سائل غسيل الأواني", name_fr: "Liquide vaisselle", kind: "product", price: 150 },
        { name_ar: "جافيل", name_fr: "Eau de Javel", kind: "product", price: 80 },
      ] },
    ],
  },
  boutique: {
    type: "boutique",
    modules: ["inventory", "barcode", "suppliers", "taxes", "promotions", "loyalty"],
    vocabulary: { item: "article", staff: "seller", customer: "customer" },
    roundingStep: 10,
    categories: [{ name_ar: "عام", name_fr: "Général", color: "#2563eb", items: [] }],
  },
  cafe: {
    type: "cafe",
    modules: ["tables", "tabs", "inventory", "taxes", "promotions", "loyalty"],
    vocabulary: { item: "item", staff: "waiter", customer: "customer" },
    roundingStep: 10,
    categories: [
      { name_ar: "مشروبات ساخنة", name_fr: "Boissons chaudes", color: "#92400e", items: [
        { name_ar: "قهوة", name_fr: "Café", kind: "product", price: 50 },
        { name_ar: "قهوة بالحليب", name_fr: "Café crème", kind: "product", price: 80 },
        { name_ar: "كابوتشينو", name_fr: "Cappuccino", kind: "product", price: 150 },
        { name_ar: "شاي", name_fr: "Thé", kind: "product", price: 50 },
      ] },
      { name_ar: "مشروبات باردة", name_fr: "Boissons fraîches", color: "#2563eb", items: [
        { name_ar: "عصير", name_fr: "Jus", kind: "product", price: 150 },
        { name_ar: "مشروب غازي", name_fr: "Soda", kind: "product", price: 100 },
      ] },
      { name_ar: "حلويات", name_fr: "Pâtisseries", color: "#db2777", items: [
        { name_ar: "كرواسون", name_fr: "Croissant", kind: "product", price: 60 },
      ] },
    ],
    optionGroups: [
      { name_ar: "السكر", name_fr: "Sucre", min: 0, max: 1, items: ["Café", "Café crème", "Cappuccino", "Thé"], choices: [
        { name_ar: "بدون سكر", name_fr: "Sans sucre", price: 0 },
        { name_ar: "قليل السكر", name_fr: "Peu sucré", price: 0 },
        { name_ar: "سكر عادي", name_fr: "Sucré", price: 0 },
      ] },
      { name_ar: "الحجم", name_fr: "Taille", min: 1, max: 1, items: ["Café", "Café crème"], choices: [
        { name_ar: "صغير", name_fr: "Petit", price: 0 },
        { name_ar: "كبير", name_fr: "Grand", price: 30 },
      ] },
    ],
  },
  restaurant: {
    type: "restaurant",
    modules: ["tables", "tabs", "inventory", "suppliers", "taxes", "kitchen", "promotions", "loyalty"],
    vocabulary: { item: "item", staff: "waiter", customer: "customer" },
    roundingStep: 10,
    kitchen: ["Sandwichs", "Plats"],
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
    optionGroups: [
      { name_ar: "الصلصات", name_fr: "Sauces", min: 0, max: 0, items: ["Sandwich chawarma", "Sandwich kebab", "Tacos"], choices: SAUCES },
      { name_ar: "إضافات", name_fr: "Suppléments", min: 0, max: 0, items: ["Sandwich chawarma", "Sandwich kebab", "Tacos", "Pizza margherita"], choices: [
        { name_ar: "جبن", name_fr: "Fromage", price: 50 },
        { name_ar: "بطاطا مقلية", name_fr: "Frites", price: 50 },
        { name_ar: "بيض", name_fr: "Œuf", price: 40 },
      ] },
      { name_ar: "بدون", name_fr: "Sans", min: 0, max: 0, items: ["Sandwich chawarma", "Sandwich kebab", "Tacos"], choices: [
        { name_ar: "بدون بصل", name_fr: "Sans oignon", price: 0 },
        { name_ar: "بدون طماطم", name_fr: "Sans tomate", price: 0 },
        { name_ar: "بدون سلطة", name_fr: "Sans salade", price: 0 },
      ] },
      { name_ar: "الحجم", name_fr: "Taille", min: 1, max: 1, items: ["Pizza margherita"], choices: [
        { name_ar: "متوسطة", name_fr: "Moyenne", price: 0 },
        { name_ar: "كبيرة", name_fr: "Grande", price: 300 },
      ] },
    ],
  },
  icecream: {
    type: "icecream",
    modules: ["tabs", "inventory", "taxes", "promotions", "loyalty"],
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
    optionGroups: [
      { name_ar: "النكهات", name_fr: "Parfums", min: 1, max: 3, items: ["1 boule", "2 boules", "3 boules", "Milk-shake"], choices: [
        { name_ar: "فانيليا", name_fr: "Vanille", price: 0 },
        { name_ar: "شوكولاتة", name_fr: "Chocolat", price: 0 },
        { name_ar: "فراولة", name_fr: "Fraise", price: 0 },
        { name_ar: "فستق", name_fr: "Pistache", price: 0 },
        { name_ar: "ليمون", name_fr: "Citron", price: 0 },
        { name_ar: "قهوة", name_fr: "Café", price: 0 },
      ] },
      { name_ar: "التقديم", name_fr: "Service", min: 1, max: 1, items: ["1 boule", "2 boules", "3 boules"], choices: [
        { name_ar: "كأس", name_fr: "Pot", price: 0 },
        { name_ar: "قرطاس", name_fr: "Cornet", price: 0 },
        { name_ar: "قرطاس بسكويت", name_fr: "Cornet gaufré", price: 30 },
      ] },
      { name_ar: "الإضافات", name_fr: "Nappage", min: 0, max: 0, items: ["1 boule", "2 boules", "3 boules", "Coupe glacée"], choices: [
        { name_ar: "صلصة شوكولاتة", name_fr: "Chocolat", price: 30 },
        { name_ar: "كراميل", name_fr: "Caramel", price: 30 },
        { name_ar: "كريمة مخفوقة", name_fr: "Chantilly", price: 40 },
      ] },
    ],
  },
  repair: {
    type: "repair",
    modules: ["services", "repairs", "inventory", "suppliers", "taxes", "promotions", "loyalty"],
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
    modules: ["inventory", "barcode", "suppliers", "taxes", "quotes", "promotions", "loyalty"],
    vocabulary: { item: "article", staff: "seller", customer: "client" },
    roundingStep: 10,
    categories: [
      { name_ar: "عدّة", name_fr: "Outillage", color: "#ea580c", items: [
        { name_ar: "مطرقة", name_fr: "Marteau", kind: "product", price: 800 },
        { name_ar: "طقم مفكات", name_fr: "Jeu de tournevis", kind: "product", price: 1200 },
        { name_ar: "مثقب كهربائي", name_fr: "Perceuse", kind: "product", price: 9500 },
      ] },
      { name_ar: "كهرباء", name_fr: "Électricité", color: "#ca8a04", items: [
        { name_ar: "كابل 2.5 مم (متر)", name_fr: "Câble 2,5 mm² (m)", kind: "product", price: 120 },
        { name_ar: "قاطع 16 أمبير", name_fr: "Disjoncteur 16 A", kind: "product", price: 650 },
        { name_ar: "مصباح LED", name_fr: "Ampoule LED", kind: "product", price: 250 },
      ] },
      { name_ar: "سباكة", name_fr: "Plomberie", color: "#2563eb", items: [
        { name_ar: "حنفية", name_fr: "Robinet", kind: "product", price: 1800 },
        { name_ar: "أنبوب PVC", name_fr: "Tube PVC", kind: "product", price: 450 },
      ] },
      { name_ar: "دهان", name_fr: "Peinture", color: "#16a34a", items: [
        { name_ar: "دهان 5 كغ", name_fr: "Peinture 5 kg", kind: "product", price: 2800 },
        { name_ar: "فرشاة", name_fr: "Pinceau", kind: "product", price: 250 },
      ] },
      { name_ar: "براغي ومسامير", name_fr: "Visserie", color: "#64748b", items: [
        { name_ar: "علبة براغي", name_fr: "Boîte de vis", kind: "product", price: 300 },
        { name_ar: "دسارات", name_fr: "Chevilles", kind: "product", price: 200 },
      ] },
    ],
  },
  autoparts: {
    type: "autoparts",
    modules: ["inventory", "barcode", "suppliers", "taxes", "quotes", "promotions", "loyalty"],
    vocabulary: { item: "article", staff: "seller", customer: "client" },
    roundingStep: 10,
    categories: [
      { name_ar: "زيوت وسوائل", name_fr: "Huiles et liquides", color: "#ca8a04", items: [
        { name_ar: "زيت محرك 5 ل", name_fr: "Huile moteur 5 L", kind: "product", price: 4200 },
        { name_ar: "سائل التبريد", name_fr: "Liquide de refroidissement", kind: "product", price: 900 },
      ] },
      { name_ar: "فلاتر", name_fr: "Filtres", color: "#2563eb", items: [
        { name_ar: "فلتر زيت", name_fr: "Filtre à huile", kind: "product", price: 800 },
        { name_ar: "فلتر هواء", name_fr: "Filtre à air", kind: "product", price: 1200 },
      ] },
      { name_ar: "مكابح", name_fr: "Freinage", color: "#dc2626", items: [
        { name_ar: "طقم وسادات الفرامل", name_fr: "Plaquettes de frein", kind: "product", price: 3500 },
      ] },
      { name_ar: "كهرباء السيارة", name_fr: "Électricité auto", color: "#7c3aed", items: [
        { name_ar: "بطارية 70 أمبير", name_fr: "Batterie 70 Ah", kind: "product", price: 14500 },
        { name_ar: "شمعة إشعال", name_fr: "Bougie d'allumage", kind: "product", price: 600 },
      ] },
      { name_ar: "دراجات نارية", name_fr: "Moto", color: "#16a34a", items: [
        { name_ar: "خوذة", name_fr: "Casque", kind: "product", price: 6500 },
        { name_ar: "سلسلة دراجة", name_fr: "Chaîne moto", kind: "product", price: 2800 },
      ] },
    ],
  },
  bakery: {
    type: "bakery",
    modules: ["inventory", "suppliers", "taxes", "preorders", "promotions", "loyalty"],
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
        { name_ar: "كعكة عيد ميلاد", name_fr: "Gâteau d'anniversaire", kind: "product", price: 3500 },
        { name_ar: "ميني بيتزا", name_fr: "Mini-pizza", kind: "product", price: 30 },
      ] },
    ],
  },
  butcher: {
    type: "butcher",
    modules: ["inventory", "barcode", "suppliers", "taxes", "expiry", "promotions", "loyalty"],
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
    modules: ["services", "repairs", "inventory", "barcode", "suppliers", "taxes", "promotions", "loyalty"],
    vocabulary: { item: "article", staff: "seller", customer: "client" },
    roundingStep: 50,
    categories: [
      { name_ar: "هواتف", name_fr: "Téléphones", color: "#2563eb", items: [
        { name_ar: "هاتف ذكي", name_fr: "Smartphone", kind: "product", price: 30000 },
        { name_ar: "هاتف بسيط", name_fr: "Téléphone simple", kind: "product", price: 3500 },
      ] },
      { name_ar: "إكسسوارات", name_fr: "Accessoires", color: "#7c3aed", items: [
        { name_ar: "شاحن", name_fr: "Chargeur", kind: "product", price: 1200 },
        { name_ar: "واقي شاشة", name_fr: "Verre trempé", kind: "product", price: 500 },
      ] },
      { name_ar: "تصليح", name_fr: "Réparations", color: "#ea580c", items: [
        { name_ar: "تغيير الشاشة", name_fr: "Changement d'écran", kind: "service", price: 3000 },
        { name_ar: "تغيير البطارية", name_fr: "Changement de batterie", kind: "service", price: 1500 },
        { name_ar: "برمجة / فلاش", name_fr: "Flash / logiciel", kind: "service", price: 1000 },
      ] },
      { name_ar: "تعبئة الرصيد", name_fr: "Flexy et recharges", color: "#16a34a", items: [] },
    ],
    serials: [{ item: "Smartphone", months: 12 }, { item: "Téléphone simple", months: 6 }],
  },
  clothing: {
    type: "clothing",
    modules: ["inventory", "barcode", "suppliers", "taxes", "promotions", "loyalty"],
    vocabulary: { item: "article", staff: "seller", customer: "client" },
    roundingStep: 50,
    categories: [
      { name_ar: "رجال", name_fr: "Homme", color: "#2563eb", items: [
        { name_ar: "قميص قطني", name_fr: "T-shirt", kind: "product", price: 1500 },
        { name_ar: "سروال جينز", name_fr: "Jean", kind: "product", price: 3500 },
      ] },
      { name_ar: "نساء", name_fr: "Femme", color: "#db2777", items: [
        { name_ar: "فستان", name_fr: "Robe", kind: "product", price: 4500 },
      ] },
      { name_ar: "أطفال", name_fr: "Enfant", color: "#16a34a", items: [] },
      { name_ar: "أحذية", name_fr: "Chaussures", color: "#92400e", items: [
        { name_ar: "حذاء رياضي", name_fr: "Baskets", kind: "product", price: 6000 },
      ] },
    ],
    variants: [
      { item: "T-shirt", sizes: ["S", "M", "L", "XL"], colors: [{ ar: "أسود", fr: "Noir" }, { ar: "أبيض", fr: "Blanc" }] },
      { item: "Jean", sizes: ["38", "40", "42", "44"], colors: [{ ar: "أزرق", fr: "Bleu" }] },
      { item: "Robe", sizes: ["S", "M", "L"], colors: [] },
      { item: "Baskets", sizes: ["40", "41", "42", "43", "44"], colors: [] },
    ],
  },
  cosmetics: {
    type: "cosmetics",
    modules: ["inventory", "barcode", "suppliers", "taxes", "expiry", "promotions", "loyalty"],
    vocabulary: { item: "product", staff: "seller", customer: "client" },
    roundingStep: 10,
    categories: [
      { name_ar: "عناية بالبشرة", name_fr: "Soins de la peau", color: "#db2777", items: [
        { name_ar: "كريم مرطب", name_fr: "Crème hydratante", kind: "product", price: 900 },
        { name_ar: "واقي شمس", name_fr: "Écran solaire", kind: "product", price: 1500 },
      ] },
      { name_ar: "مكياج", name_fr: "Maquillage", color: "#be185d", items: [
        { name_ar: "أحمر شفاه", name_fr: "Rouge à lèvres", kind: "product", price: 700 },
        { name_ar: "ماسكارا", name_fr: "Mascara", kind: "product", price: 850 },
      ] },
      { name_ar: "عطور", name_fr: "Parfums", color: "#7c3aed", items: [
        { name_ar: "عطر 100 مل", name_fr: "Parfum 100 ml", kind: "product", price: 3500 },
      ] },
      { name_ar: "نظافة", name_fr: "Hygiène", color: "#2563eb", items: [
        { name_ar: "شامبو", name_fr: "Shampooing", kind: "product", price: 450 },
        { name_ar: "مزيل العرق", name_fr: "Déodorant", kind: "product", price: 400 },
      ] },
    ],
  },
  other: {
    type: "other",
    modules: ["taxes", "promotions", "loyalty"],
    vocabulary: { item: "item", staff: "staff", customer: "customer" },
    roundingStep: 1,
    categories: [{ name_ar: "عام", name_fr: "Général", color: "#2563eb", items: [] }],
  },
};
