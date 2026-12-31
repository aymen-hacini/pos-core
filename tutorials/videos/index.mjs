/** Four sets of films, one folder each. The order in a list is the order (and the number) in the folder. */
import business from "./business.mjs";
import checkout from "./checkout.mjs";
import goods from "./goods.mjs";
import { SHOPS } from "./shops.mjs";
import start from "./start.mjs";
import trades from "./trades.mjs";

const SELL = ["first-start", "tour", "sale", "discount", "payments", "credit"];
const RUN = ["loyalty", "promotions", "whatsapp", "customer-screen", "reports", "profit", "staff", "taxes", "settings", "several-tills", "cloud", "updates", "audit"];

export const SETS = {
  grocery: { folder: "البقالة", list: [...SELL, "several-customers", "refund", "drawer", "catalogue", "barcode", "starter-list", "stock", "expiry", "suppliers", "reorder", ...RUN] },
  restaurant: { folder: "المطعم", list: [...SELL, "tables", "kitchen", "options", "several-customers", "refund", "drawer", "catalogue", "stock", "suppliers", "reorder", ...RUN] },
  clothing: { folder: "الملابس", list: [...SELL, "sizes-colours", "refund", "drawer", "catalogue", "barcode", "stock", "suppliers", "reorder", ...RUN] },
  general: { folder: "عام لكل النشاطات", list: [...SELL, "refund", "drawer", "catalogue", "barcode", "stock", "expiry", "suppliers", "reorder", ...RUN,
    "weight", "warranty", "repairs", "quotes", "preorders", "queue", "appointments", "commissions"] },
};

/** Every film: id "<set>/<name>", and the path of its MP4 with its Arabic name. */
export const VIDEOS = Object.entries(SETS).flatMap(([set, { folder, list }]) => {
  const all = [start, checkout, goods, trades, business].flatMap((f) => f(SHOPS[set]));
  return list.map((name, i) => {
    const v = all.find((x) => x.id.replace(/^\d+-/, "") === name);
    if (!v) throw new Error(`no film ${name}`);
    return { ...v, id: `${set}/${name}`, name, file: `${folder}/${String(i + 1).padStart(2, "0")} - ${v.title.replace(/[؟?:/]/g, "").trim()}.mp4` };
  });
});
