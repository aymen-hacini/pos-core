import { describe, expect, it } from "vitest";
import { saveCustomer } from "../src/core/customers";
import { createSale, getSale, previewAdjustments, refundSale, voidSale } from "../src/core/sales";
import { openShift } from "../src/core/shifts";
import { adjustPoints, pointsBalance, saveProfile, setLoyaltyConfig } from "../src/modules/loyalty";
import { applyPromotions, isLive, type EngineLine, type Promo } from "../src/modules/promotions/engine";
import { savePromotion } from "../src/modules/promotions";
import { campaignTargets, fillMessage } from "../src/modules/promotions/campaigns";
import { waLink, waNumber } from "../src/core/whatsapp";
import { barbershop } from "./support/fixture";

const promo = (p: Partial<Promo>): Promo => ({ id: "p", name_fr: "Promo", name_ar: "عرض", kind: "percent", rule: {}, code: null, active: 1, starts_on: null, ends_on: null, max_uses: null, ...p });
const line = (index: number, itemId: string, qty: number, unitPrice: number, categoryId: string | null = null): EngineLine => ({ index, itemId, categoryId, qty, unitPrice, weighed: false, manual: false });

describe("promotions engine", () => {
  const at = (h: number, m = 0, day = 9) => new Date(2026, 11, day, h, m); // 9 Dec 2026 is a Wednesday

  it("happy hour runs only in its window and days", () => {
    const p = promo({ rule: { value: 20, from: "15:00", to: "17:00", days: [3] } });
    expect(isLive(p, at(15, 30))).toBe(true);
    expect(isLive(p, at(17, 0))).toBe(false);
    expect(isLive(p, at(15, 30, 10))).toBe(false);
    expect(applyPromotions([p], [line(0, "cafe", 2, 50)], { now: at(16) })).toEqual([{ promoId: "p", label: "Promo | عرض", amount: 20, lineIndex: 0 }]);
  });

  it("buy 2 get 1 frees the cheapest of each group of three, and offers never stack", () => {
    const bx = promo({ id: "bx", kind: "bxgy", rule: { buy: 2, get: 1, categories: ["drinks"] } });
    const pc = promo({ id: "pc", kind: "percent", rule: { value: 10 } });
    const hits = applyPromotions([bx, pc], [line(0, "soda", 2, 120, "drinks"), line(1, "water", 2, 40, "drinks")], { now: at(10) });
    // soda 120, soda 120, water 40 -> water free; the last water gets 10 % (4).
    expect(hits).toEqual([
      { promoId: "bx", label: "Promo | عرض", amount: 40, lineIndex: 1 },
      { promoId: "pc", label: "Promo | عرض", amount: 4, lineIndex: 1 },
    ]);
  });

  it("menus take one of each group at a set price; coupons and birthday apply to what is left", () => {
    const menu = promo({ id: "m", kind: "bundle", rule: { price: 400, groups: [{ items: [], categories: ["sand"] }, { items: ["soda"], categories: [] }] } });
    const cp = promo({ id: "c", kind: "coupon", code: "BIENVENUE", rule: { value: 10, percent: true, minTotal: 500 } });
    const bd = promo({ id: "b", kind: "birthday", rule: { value: 10 } });
    const lines = [line(0, "kebab", 2, 400, "sand"), line(1, "soda", 1, 100)];
    const hits = applyPromotions([menu, cp, bd], lines, { now: at(12), coupons: ["bienvenue"], birthday: "12-11" });
    // One kebab (400) + the soda (100) = 500 for 400: 100 saved, shared 80 / 20.
    expect(hits.filter((h) => h.promoId === "m").map((h) => [h.lineIndex, h.amount])).toEqual([[0, 80], [1, 20]]);
    const menuHits = applyPromotions([menu], lines, { now: at(12) });
    expect(menuHits.reduce((n, h) => n + h.amount, 0)).toBe(100);
    // Total 900 - 100 = 800; birthday 10 % = 80; coupon 10 % of 720 = 72.
    expect(hits.filter((h) => h.lineIndex === null).map((h) => [h.promoId, h.amount])).toEqual([["b", 80], ["c", 72]]);
    expect(() => applyPromotions([cp], [line(0, "x", 1, 100)], { now: at(12), coupons: ["BIENVENUE"] })).toThrow("coupon_min_total");
    expect(() => applyPromotions([cp], [line(0, "x", 1, 100)], { now: at(12), coupons: ["NOPE"] })).toThrow("coupon_unknown");
  });
});

describe("promotions and loyalty in a sale", () => {
  it("applies offers inside the sale, lists them for the receipt, then earns and spends points", async () => {
    const { ctx, db, owner, byFr } = await barbershop();
    await openShift(ctx, owner, 0);
    const gel = byFr("Gel coiffant"); // 350
    const cut = byFr("Coupe homme"); // 400
    await savePromotion(ctx, owner, { name_fr: "2 gels = 1 offert", name_ar: "", kind: "bxgy", rule: { buy: 1, get: 1, items: [gel.id] } });
    await savePromotion(ctx, owner, { name_fr: "Bienvenue", name_ar: "مرحبا", kind: "coupon", code: "hello1", rule: { value: 100 }, max_uses: 1 });
    await setLoyaltyConfig(ctx, owner, { mode: "amount", perDinars: 100, perVisit: 1, minTicket: 0, redeemPoints: 10, redeemValue: 50 });
    const c = await saveCustomer(ctx, owner, { name: "Karim", phone: "0550123456" });

    const input = { lines: [{ itemId: gel.id, qty: 2 }, { itemId: cut.id, qty: 1, staffId: owner.id }], customerId: c, coupons: ["HELLO1"] };
    const preview = await previewAdjustments(ctx, { ...input, payments: [] }, [
      { itemId: gel.id, qty: 2, unitPrice: 350, discount: 0, weighed: false, manual: false },
      { itemId: cut.id, qty: 1, unitPrice: 400, discount: 0, weighed: false, manual: false },
    ], 0);
    expect(preview.map((a) => a.amount)).toEqual([350, 100]);
    const s1 = await createSale(ctx, owner, { ...input, payments: [{ method: "cash", amount: 650 }] });
    const sale = (await getSale(ctx, s1.id))!;
    expect(sale).toMatchObject({ subtotal: 1100, discount: 450, total: 650 });
    expect(sale.discounts.map((d) => [d.label, d.amount, d.line_id === sale.lines[0]!.id])).toEqual([["2 gels = 1 offert", 350, true], ["Bienvenue | مرحبا", 100, false]]);
    expect(await pointsBalance(db, c)).toBe(6);
    // The coupon is used up.
    await expect(createSale(ctx, owner, { lines: [{ itemId: cut.id, qty: 1, staffId: owner.id }], coupons: ["hello1"], payments: [{ method: "cash", amount: 300 }] })).rejects.toMatchObject({ code: "coupon_used_up" });

    // Spend 10 points = 50 DA; the till cannot spend points the customer does not have.
    await adjustPoints(ctx, owner, { customerId: c, points: 4, note: "cadeau", bonus: true });
    await expect(createSale(ctx, owner, { lines: [{ itemId: cut.id, qty: 1, staffId: owner.id }], customerId: c, redeemPoints: 20, payments: [{ method: "cash", amount: 300 }] })).rejects.toMatchObject({ code: "not_enough_points" });
    const s2 = await createSale(ctx, owner, { lines: [{ itemId: cut.id, qty: 1, staffId: owner.id }], customerId: c, redeemPoints: 10, payments: [{ method: "cash", amount: 350 }] });
    expect(await pointsBalance(db, c)).toBe(10 - 10 + 3);
    // Void gives the points back and takes the earned ones.
    await voidSale(ctx, owner, s2.id, "erreur");
    expect(await pointsBalance(db, c)).toBe(10);
    // A full refund takes back what the sale earned.
    await refundSale(ctx, owner, { saleId: s1.id, method: "cash", reason: "retour" });
    expect(await pointsBalance(db, c)).toBe(4);
  });

  it("finds campaign audiences and fills messages", async () => {
    const { ctx, owner, byFr } = await barbershop();
    await openShift(ctx, owner, 0);
    const a = await saveCustomer(ctx, owner, { name: "Amine", phone: "0661 11 22 33" });
    const b = await saveCustomer(ctx, owner, { name: "Sara", phone: "0770112233" });
    await saveProfile(ctx, b, { birthday: "12-20", marketingOk: true });
    await saveProfile(ctx, a, { birthday: null, marketingOk: false });
    for (let i = 0; i < 3; i++) await createSale(ctx, owner, { lines: [{ itemId: byFr("Gel coiffant").id, qty: 1 }], customerId: b, payments: [{ method: "cash", amount: 350 }] });
    expect((await campaignTargets(ctx, "all", "x")).map((t) => t.name)).toEqual(["Sara"]);
    expect((await campaignTargets(ctx, "loyal", "x")).map((t) => t.name)).toEqual(["Sara"]);
    expect((await campaignTargets(ctx, "birthday", "x")).map((t) => t.name)).toEqual(["Sara"]);
    expect(fillMessage("Bonjour {name}, {points} points chez {shop}", { name: "Sara", points: 10, balance: "", shop: "Salon" })).toBe("Bonjour Sara, 10 points chez Salon");
  });
});

describe("WhatsApp links", () => {
  it("turns Algerian numbers into international form", () => {
    expect(waNumber("0550 12 34 56")).toBe("213550123456");
    expect(waNumber("+213 550 123 456")).toBe("213550123456");
    expect(waNumber("00213550123456")).toBe("213550123456");
    expect(waNumber("550123456")).toBe("213550123456");
    expect(waNumber("021 23 45 67")).toBe("21321234567");
    expect(waNumber("+33612345678")).toBe("33612345678");
    expect(waNumber("12")).toBeNull();
    expect(waLink("0550123456", "Merci & à bientôt")).toBe("https://wa.me/213550123456?text=Merci%20%26%20%C3%A0%20bient%C3%B4t");
    expect(waLink("", "x")).toBe("https://wa.me/?text=x");
  });
});
