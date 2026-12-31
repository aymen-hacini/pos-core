/**
 * The promotions engine: pure functions, no database, shared by the till's
 * screen (to show the discount as the cart fills) and by the sale itself (to
 * apply it). Each unit in the cart gets at most one promotion, so offers
 * never stack; then ticket-wide offers (birthday, coupon) apply to what is left.
 *
 * Order: menus/bundles, then "buy X get Y", then percent/amount off, then the
 * birthday offer, then coupons. Lines where the cashier changed the price or
 * gave a discount are left alone.
 */

export type PromoKind = "percent" | "amount" | "bxgy" | "bundle" | "coupon" | "birthday";

/** Which products an offer is for: listed items and/or categories; both empty = everything. */
export interface Target { items: string[]; categories: string[] }

export interface PromoRule extends Partial<Target> {
  /** percent: % off; amount: DA off each unit; coupon: % or DA off the ticket; birthday: % off the ticket. */
  value?: number;
  /** coupon: value is a percentage (else dinars). */
  percent?: boolean;
  /** percent / amount: only from this many matching units in the cart (volume discount). */
  minQty?: number;
  /** bxgy: for every `buy` units, `get` more at `getPercent` % off (100 = free). */
  buy?: number;
  get?: number;
  getPercent?: number;
  /** bundle: one unit from each group for `price`. */
  groups?: Target[];
  price?: number;
  /** coupon: smallest ticket it works on. */
  minTotal?: number;
  /** When it runs: days of the week (0 = Sunday) and a time window "HH:MM" (to may pass midnight). */
  days?: number[];
  from?: string;
  to?: string;
}

export interface Promo {
  id: string;
  name_fr: string;
  name_ar: string;
  kind: PromoKind;
  rule: PromoRule;
  code: string | null;
  active: number;
  starts_on: string | null;
  ends_on: string | null;
  max_uses: number | null;
}

export interface EngineLine {
  index: number;
  itemId: string;
  categoryId: string | null;
  qty: number;
  unitPrice: number;
  weighed: boolean;
  manual: boolean;
}

export interface EngineContext {
  now: Date;
  /** The customer's birthday (MM-DD or YYYY-MM-DD) when a customer is on the ticket. */
  birthday?: string | null;
  /** Birthday offers already used by this customer this year (promo ids). */
  birthdayUsed?: Set<string>;
  /** Coupon codes typed at the till, upper-cased. */
  coupons?: string[];
}

export interface PromoHit { promoId: string; label: string; amount: number; lineIndex: number | null }

export class PromoError extends Error {
  constructor(public code: "coupon_unknown" | "coupon_min_total", public details: Record<string, unknown> = {}) { super(code); }
}

const pad = (n: number) => String(n).padStart(2, "0");
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Is the offer running at `now` (dates, days of the week, hours)? */
export function isLive(p: Pick<Promo, "active" | "starts_on" | "ends_on" | "rule">, now: Date): boolean {
  if (!p.active) return false;
  const day = localDay(now);
  if (p.starts_on && day < p.starts_on) return false;
  if (p.ends_on && day > p.ends_on) return false;
  const r = p.rule;
  if (r.days?.length && !r.days.includes(now.getDay())) return false;
  if (r.from && r.to) {
    const hm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const inside = r.from <= r.to ? hm >= r.from && hm < r.to : hm >= r.from || hm < r.to;
    if (!inside) return false;
  }
  return true;
}

const matches = (t: Partial<Target> | undefined, l: EngineLine) => {
  const items = t?.items ?? [];
  const cats = t?.categories ?? [];
  if (!items.length && !cats.length) return true;
  return items.includes(l.itemId) || (!!l.categoryId && cats.includes(l.categoryId));
};

/** Units of one line not yet taken by an offer. Counted, not listed: a quantity typed by mistake can be huge. */
interface Stack { line: EngineLine; price: number; left: number }

/** Days between two MM-DD dates, either way round the year. */
function daysApart(a: string, b: string): number {
  const d = (s: string) => { const [m, dd] = s.split("-").map(Number); return Date.UTC(2024, m! - 1, dd!); };
  const diff = Math.abs(d(a) - d(b)) / 86400_000;
  return Math.min(diff, 366 - diff);
}

export const promoLabel = (p: Pick<Promo, "name_fr" | "name_ar">) => (p.name_fr && p.name_ar && p.name_fr !== p.name_ar ? `${p.name_fr} | ${p.name_ar}` : p.name_fr || p.name_ar);

export function applyPromotions(promos: Promo[], lines: EngineLine[], ctx: EngineContext): PromoHit[] {
  const live = promos.filter((p) => isLive(p, ctx.now));
  // Weighed lines are a single unit at the line's price.
  const stacks: Stack[] = lines.filter((l) => !l.manual && l.unitPrice > 0 && l.qty > 0).map((l) => ({ line: l, price: l.unitPrice, left: l.qty }));
  const hits = new Map<string, PromoHit>();
  const hit = (p: Promo, lineIndex: number | null, amount: number) => {
    if (amount <= 0) return;
    const key = `${p.id}|${lineIndex ?? ""}`;
    const h = hits.get(key) ?? { promoId: p.id, label: promoLabel(p), amount: 0, lineIndex };
    h.amount += amount;
    hits.set(key, h);
  };
  /** What is left of the matching lines, dearest first. */
  const free = (pred: (l: EngineLine) => boolean) => stacks.filter((s) => s.left > 0 && pred(s.line)).sort((a, b) => b.price - a.price);
  /** `count` units off the front of the pool, as runs of units of one line. */
  const take = (pool: Stack[], count: number) => {
    const runs: { stack: Stack; n: number }[] = [];
    for (const stack of pool) {
      if (count <= 0) break;
      const n = Math.min(stack.left, count);
      if (n > 0) runs.push({ stack, n });
      count -= n;
    }
    return runs;
  };

  // 1. Menus and bundles: one of each group for a set price, as many times as the cart allows.
  for (const p of live.filter((x) => x.kind === "bundle")) {
    const groups = p.rule.groups ?? [];
    if (!groups.length || p.rule.price === undefined) continue;
    const pools = groups.map((g) => free((l) => !l.weighed && matches(g, l)));
    for (;;) {
      const picked: Stack[] = [];
      const taken = (s: Stack) => picked.filter((x) => x === s).length;
      for (const pool of pools) {
        const s = pool.find((x) => x.left > taken(x));
        if (!s) break;
        picked.push(s);
      }
      if (picked.length < groups.length) break;
      const full = picked.reduce((n, s) => n + s.price, 0);
      const saving = full - p.rule.price;
      if (saving <= 0) break;
      // The same menu again and again until one of its lines runs out.
      const times = Math.min(...picked.map((s) => Math.floor(s.left / taken(s))));
      for (const s of picked) s.left -= times;
      // Shared over the menu's lines in proportion to their price; the last takes the rounding.
      let rest = saving;
      picked.forEach((s, i) => {
        const part = i === picked.length - 1 ? rest : Math.round((saving * s.price) / full);
        rest -= part;
        hit(p, s.line.index, part * times);
      });
    }
  }

  // 2. Buy X get Y: in each group of X + Y matching units, the cheapest Y are free (or at a %).
  for (const p of live.filter((x) => x.kind === "bxgy")) {
    const buy = p.rule.buy ?? 0;
    const get = p.rule.get ?? 0;
    if (buy < 1 || get < 1) continue;
    const pct = Math.min(100, Math.max(1, p.rule.getPercent ?? 100));
    const size = buy + get;
    const pool = free((l) => !l.weighed && matches(p.rule, l));
    let units = pool.reduce((n, s) => n + s.left, 0);
    while (units >= size) {
      const first = pool.find((s) => s.left > 0)!;
      // Whole groups inside one line go together; a group over several lines is worked out on its own.
      const times = Math.max(1, Math.floor(first.left / size));
      for (const r of take(pool, buy)) r.stack.left -= r.n * times;
      for (const r of take(pool, get)) {
        r.stack.left -= r.n * times;
        hit(p, r.stack.line.index, Math.round((r.stack.price * pct) / 100) * r.n * times);
      }
      units -= size * times;
    }
  }

  // 3. Percent or amount off matching units (happy hour, end of day, volume discount).
  for (const p of live.filter((x) => x.kind === "percent" || x.kind === "amount")) {
    const value = p.rule.value ?? 0;
    if (value <= 0) continue;
    const pool = free((l) => matches(p.rule, l));
    if (pool.reduce((n, s) => n + s.left, 0) < (p.rule.minQty ?? 1)) continue;
    for (const s of pool) {
      hit(p, s.line.index, (p.kind === "percent" ? Math.round((s.price * Math.min(100, value)) / 100) : Math.min(s.price, value)) * s.left);
      s.left = 0;
    }
  }

  let total = lines.reduce((n, l) => n + l.qty * l.unitPrice, 0) - [...hits.values()].reduce((n, h) => n + h.amount, 0);

  // 4. Birthday: once a year per customer, in the week of the birthday.
  if (ctx.birthday) {
    const today = localDay(ctx.now).slice(5);
    const p = live.find((x) => x.kind === "birthday" && !ctx.birthdayUsed?.has(x.id));
    if (p && daysApart(ctx.birthday.slice(-5), today) <= 3 && total > 0) {
      const amount = Math.round((total * Math.min(100, p.rule.value ?? 0)) / 100);
      hit(p, null, amount);
      total -= amount;
    }
  }

  // 5. Coupons typed at the till.
  for (const code of ctx.coupons ?? []) {
    const p = promos.find((x) => x.kind === "coupon" && x.code?.toUpperCase() === code.toUpperCase());
    if (!p || !isLive(p, ctx.now)) throw new PromoError("coupon_unknown", { code });
    if (p.rule.minTotal && total < p.rule.minTotal) throw new PromoError("coupon_min_total", { code, min: p.rule.minTotal });
    const amount = p.rule.percent ? Math.round((total * Math.min(100, p.rule.value ?? 0)) / 100) : Math.min(total, p.rule.value ?? 0);
    hit(p, null, amount);
    total -= amount;
  }
  return [...hits.values()].filter((h) => h.amount > 0);
}
