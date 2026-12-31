/** The shop of each set of films: the same lessons, filmed in that business's own app with its own goods. */
import { all, products, shop } from "../seeds.mjs";

const make = (ed, name, o) => ({
  ed, name,
  shop: (opt) => (o.more ? all(shop(ed, name, opt), products(o.more)) : shop(ed, name, opt)),
  /** A product on the sale screen. */
  t: (text) => `[data-tile]:has-text("${text}")`,
  big: o.a2 ?? o.d,
  ...o,
});

// a, b, d, e: products sold in one click (no size or option to choose). fr: their French names, used by the seeds.
export const SHOPS = {
  grocery: make("grocery", "سوبيرات البركة", {
    a: "قهوة 250 غ", b: "ياغورت", d: "زيت 5 ل", e: "جبن", fr: { a: "Café 250 g", b: "Yaourt", d: "Huile 5 L", e: "Fromage portions" },
    find: "عصير", given: "1000", off: "50", costD: "560", reason: "العلبة محلولة",
    newItem: { name: "معجون طماطم", price: "220", cost: "180", photo: "tomato" }, scanned: { name: "بسكويت", price: "60" },
    promo: { idea: "اشترِ 2", add: ["عصير 1 ل", "عصير 1 ل", "مشروب غازي 1 ل"] },
  }),
  restaurant: make("restaurant", "مطعم الياسمين", {
    more: [["أطباق", "Plats", [["سلطة", "Salade", 250], ["حساء", "Chorba", 200]]], ["مشروبات", "Boissons", [["عصير برتقال", "Jus d'orange", 200], ["ليمونادة", "Limonade", 80]]], ["تحلية", "Desserts", [["مثلجات", "Glace", 150], ["كريم كراميل", "Crème caramel", 180]]]],
    stock: { only: ["Soda", "Eau minérale", "Jus d'orange", "Limonade", "Glace", "Crème caramel"] },
    a: "عصير برتقال", b: "مشروب غازي", d: "ماء معدني", e: "مشروب غازي", fr: { a: "Jus d'orange", b: "Soda", d: "Eau minérale", e: "Soda" },
    a2: "صحن مشاوي", find: "سلطة", buy: "ليمونادة", given: "1000", off: "50", costD: "30", reason: "غلطة في الطلب",
    newItem: { name: "برغر", price: "450", cost: "250", photo: "burger" }, scanned: { name: "عصير علبة", price: "120" },
    promo: { idea: "وجبة", add: ["سندويتش شاورما", "مشروب غازي"] },
  }),
  clothing: make("clothing", "بوتيك الأناقة", {
    more: [["إكسسوارات", "Accessoires", [["حقيبة يد", "Sac à main", 3200], ["حزام جلدي", "Ceinture", 1800], ["قبعة", "Casquette", 900], ["جوارب", "Chaussettes", 250]]]],
    a: "حزام جلدي", b: "جوارب", d: "حقيبة يد", e: "قبعة", fr: { a: "Ceinture", b: "Chaussettes", d: "Sac à main", e: "Casquette" },
    find: "قبعة", given: "5000", off: "200", costD: "2100", reason: "المقاس صغير",
    newItem: { name: "وشاح", price: "1200", cost: "700", photo: "scarf" }, scanned: { name: "نظارات شمسية", price: "1500" },
    promo: { idea: "القطعة الثانية", add: ["حزام جلدي", "قبعة"] },
  }),
  general: make("cosmetics", "محل الياسمين", {
    a: "كريم مرطب", b: "شامبو", d: "عطر 100 مل", e: "مزيل العرق", fr: { a: "Crème hydratante", b: "Shampooing", d: "Parfum 100 ml", e: "Déodorant" },
    find: "ماسكارا", given: "4000", off: "100", costD: "2600", reason: "ما عجبوش",
    newItem: { name: "كريم اليدين", price: "650", cost: "480", photo: "cream" }, scanned: { name: "صابون", price: "120" },
    promo: { idea: "3 بسعر 2", add: ["شامبو", "شامبو", "مزيل العرق"] },
  }),
};
