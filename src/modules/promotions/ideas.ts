/**
 * Ready-made offers for each kind of business, shown as "ideas" in the
 * marketing screen. Products and categories are named by their French name
 * in the starter catalogue; the screen links them to the shop's own items
 * (or leaves the offer on everything when a name is not found), then opens
 * the editor so the owner checks it before saving.
 */
import type { BusinessType } from "../../core/presets";
import type { PromoKind, PromoRule } from "./engine";

export interface PromoIdea {
  id: string;
  name_fr: string;
  name_ar: string;
  kind: PromoKind;
  rule: Omit<PromoRule, "items" | "categories" | "groups"> & {
    items?: string[];
    categories?: string[];
    groups?: { items?: string[]; categories?: string[] }[];
  };
  code?: string;
}

const birthday: PromoIdea = { id: "birthday", name_fr: "Anniversaire −10 %", name_ar: "عيد الميلاد −10%", kind: "birthday", rule: { value: 10 } };
const welcome: PromoIdea = { id: "welcome", name_fr: "Bienvenue −200 DA", name_ar: "مرحبًا −200 دج", kind: "coupon", code: "BIENVENUE", rule: { value: 200, minTotal: 1500 } };

export const PROMO_IDEAS: Partial<Record<BusinessType, PromoIdea[]>> = {
  grocery: [
    { id: "3for2", name_fr: "2 achetés + 1 offert", name_ar: "اشترِ 2 واحصل على الثالث مجانًا", kind: "bxgy", rule: { buy: 2, get: 1, categories: ["Boissons"] } },
    { id: "weekend", name_fr: "Week-end −5 % entretien", name_ar: "عطلة نهاية الأسبوع −5% على مواد التنظيف", kind: "percent", rule: { value: 5, days: [5, 6], categories: ["Entretien"] } },
    welcome, birthday,
  ],
  cafe: [
    { id: "happy", name_fr: "Happy hour −20 %", name_ar: "ساعة التخفيض −20%", kind: "percent", rule: { value: 20, from: "15:00", to: "17:00", categories: ["Boissons chaudes", "Boissons fraîches"] } },
    { id: "breakfast", name_fr: "Petit-déj café + croissant", name_ar: "فطور: قهوة + كرواسون", kind: "bundle", rule: { price: 100, from: "06:00", to: "10:30", groups: [{ categories: ["Boissons chaudes"] }, { items: ["Croissant"] }] } },
    birthday,
  ],
  restaurant: [
    { id: "menu", name_fr: "Menu sandwich + boisson", name_ar: "وجبة: سندويتش + مشروب", kind: "bundle", rule: { price: 400, groups: [{ categories: ["Sandwichs"] }, { categories: ["Boissons"] }] } },
    { id: "lunch", name_fr: "Midi −10 % sur les plats", name_ar: "الغداء −10% على الأطباق", kind: "percent", rule: { value: 10, from: "12:00", to: "14:00", days: [0, 1, 2, 3, 4], categories: ["Plats"] } },
    { id: "family", name_fr: "Famille : 4 tacos = 3", name_ar: "العائلة: 4 طاكوس بسعر 3", kind: "bxgy", rule: { buy: 3, get: 1, items: ["Tacos"] } },
    birthday,
  ],
  icecream: [
    { id: "happy", name_fr: "Happy hour −20 %", name_ar: "ساعة التخفيض −20%", kind: "percent", rule: { value: 20, from: "14:00", to: "16:00", categories: ["Glaces"] } },
    { id: "duo", name_fr: "2e coupe à −50 %", name_ar: "الكأس الثانية بنصف السعر", kind: "bxgy", rule: { buy: 1, get: 1, getPercent: 50, items: ["Coupe glacée"] } },
    birthday,
  ],
  bakery: [
    { id: "evening", name_fr: "Fin de journée −30 %", name_ar: "نهاية اليوم −30%", kind: "percent", rule: { value: 30, from: "19:00", to: "21:00", categories: ["Pâtisseries"] } },
    { id: "dozen", name_fr: "5 croissants + 1 offert", name_ar: "5 كرواسون + 1 مجانًا", kind: "bxgy", rule: { buy: 5, get: 1, items: ["Croissant", "Pain au chocolat"] } },
    birthday,
  ],
  barbershop: [
    { id: "tuesday", name_fr: "Mardi −10 %", name_ar: "الثلاثاء −10%", kind: "percent", rule: { value: 10, days: [2], categories: ["Coupes", "Barbe"] } },
    { id: "kids", name_fr: "Père + fils", name_ar: "الأب والابن", kind: "bundle", rule: { price: 600, groups: [{ items: ["Coupe homme"] }, { items: ["Coupe enfant"] }] } },
    { ...birthday, name_fr: "Anniversaire −20 %", name_ar: "عيد الميلاد −20%", rule: { value: 20 } },
  ],
  clothing: [
    { id: "sale", name_fr: "Soldes −30 %", name_ar: "تخفيضات −30%", kind: "percent", rule: { value: 30 } },
    { id: "second", name_fr: "2e article à −50 %", name_ar: "القطعة الثانية بنصف السعر", kind: "bxgy", rule: { buy: 1, get: 1, getPercent: 50 } },
    welcome, birthday,
  ],
  cosmetics: [
    { id: "3for2", name_fr: "3 pour le prix de 2", name_ar: "3 بسعر 2", kind: "bxgy", rule: { buy: 2, get: 1, categories: ["Soins de la peau", "Hygiène"] } },
    { ...birthday, name_fr: "Anniversaire −15 %", name_ar: "عيد الميلاد −15%", rule: { value: 15 } },
    welcome,
  ],
  hardware: [
    { id: "volume", name_fr: "Dès 10 pièces −5 %", name_ar: "ابتداءً من 10 قطع −5%", kind: "percent", rule: { value: 5, minQty: 10, categories: ["Visserie", "Électricité", "Plomberie"] } },
    { id: "pro", name_fr: "Artisans −5 %", name_ar: "الحرفيون −5%", kind: "coupon", code: "PRO", rule: { value: 5, percent: true, minTotal: 5000 } },
  ],
  autoparts: [
    { id: "service", name_fr: "Vidange : huile + filtre", name_ar: "تغيير الزيت: زيت + فلتر", kind: "bundle", rule: { price: 4700, groups: [{ items: ["Huile moteur 5 L"] }, { items: ["Filtre à huile"] }] } },
    { id: "pro", name_fr: "Garages −5 %", name_ar: "الورشات −5%", kind: "coupon", code: "GARAGE", rule: { value: 5, percent: true, minTotal: 5000 } },
  ],
  phone: [
    { id: "pack", name_fr: "Pack téléphone + verre trempé", name_ar: "باقة: هاتف + واقي شاشة", kind: "bundle", rule: { price: 30000, groups: [{ items: ["Smartphone"] }, { items: ["Verre trempé"] }] } },
    { id: "acc", name_fr: "Accessoires : 2e à −50 %", name_ar: "الإكسسوار الثاني بنصف السعر", kind: "bxgy", rule: { buy: 1, get: 1, getPercent: 50, categories: ["Accessoires"] } },
    birthday,
  ],
  butcher: [
    { id: "friday", name_fr: "Vendredi −5 % sur le haché", name_ar: "الجمعة −5% على اللحم المفروم", kind: "percent", rule: { value: 5, days: [5], categories: ["Haché et merguez"] } },
    birthday,
  ],
  repair: [
    { id: "back", name_fr: "Client fidèle −500 DA", name_ar: "زبون وفي −500 دج", kind: "coupon", code: "FIDELE", rule: { value: 500, minTotal: 3000 } },
    birthday,
  ],
};

/** Ideas for a business (generic ones when none are written for it). */
export function promoIdeas(type: BusinessType | string): PromoIdea[] {
  return PROMO_IDEAS[type as BusinessType] ?? [welcome, birthday];
}

/** Links an idea's product and category names to the shop's own ids. */
export function resolveIdea(idea: PromoIdea, items: { id: string; name_fr: string }[], cats: { id: string; name_fr: string }[]): PromoRule {
  const itemIds = (names?: string[]) => (names ?? []).flatMap((n) => items.filter((i) => i.name_fr === n).map((i) => i.id));
  const catIds = (names?: string[]) => (names ?? []).flatMap((n) => cats.filter((c) => c.name_fr === n).map((c) => c.id));
  const { groups, items: _i, categories: _c, ...rest } = idea.rule;
  return {
    ...rest,
    items: itemIds(idea.rule.items),
    categories: catIds(idea.rule.categories),
    ...(groups ? { groups: groups.map((g) => ({ items: itemIds(g.items), categories: catIds(g.categories) })) } : {}),
  };
}
