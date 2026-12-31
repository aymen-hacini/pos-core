import { isolateLtr } from "./bidi";
import { assertInt, PosError } from "./util";

/** Amounts are integer dinars everywhere. */
export type Dzd = number;

/** Rounds a total to the shop's step (e.g. 10 DA), half up. Returns the adjustment. */
export function roundingAdjustment(total: Dzd, step: number): Dzd {
  assertInt(total);
  if (!Number.isSafeInteger(step) || step < 1) throw new PosError("invalid_rounding_step");
  if (step === 1) return 0;
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const rounded = Math.floor((abs + step / 2) / step) * step;
  return sign * rounded - total;
}

/** Percent discounts are rounded to whole dinars, half up. */
export function percentOf(amount: Dzd, percent: number): Dzd {
  assertInt(amount);
  if (!(percent >= 0 && percent <= 100)) throw new PosError("invalid_percent");
  return Math.round((amount * percent) / 100);
}

/** Algerian notes and coins in circulation, largest first. 200 DA exists as both. */
export const DENOMINATIONS: { value: Dzd; kind: "note" | "coin" }[] = [
  { value: 2000, kind: "note" },
  { value: 1000, kind: "note" },
  { value: 500, kind: "note" },
  { value: 200, kind: "note" },
  { value: 200, kind: "coin" },
  { value: 100, kind: "coin" },
  { value: 50, kind: "coin" },
  { value: 20, kind: "coin" },
  { value: 10, kind: "coin" },
  { value: 5, kind: "coin" },
];

export type DenominationCount = { value: Dzd; kind: "note" | "coin"; count: number };

export function sumDenominations(counts: DenominationCount[]): Dzd {
  let total = 0;
  for (const c of counts) {
    if (!Number.isSafeInteger(c.count) || c.count < 0) throw new PosError("invalid_count");
    total += c.value * c.count;
  }
  return total;
}

/** Quick-cash buttons: the exact amount plus the next notes above it. */
export function quickCashOptions(due: Dzd): Dzd[] {
  if (due <= 0) return [];
  const opts = new Set<Dzd>([due]);
  for (const step of [100, 200, 500, 1000, 2000]) {
    opts.add(Math.ceil(due / step) * step);
  }
  return [...opts].filter((v) => v >= due).sort((a, b) => a - b).slice(0, 5);
}

/** Thousands are joined by no-break spaces: a plain space flips the groups in Arabic text ("200 3" for 3 200). */
export function formatDzd(amount: Dzd, numerals: "latin" | "arabic" = "latin", suffix = "DA"): string {
  const s = Math.abs(amount).toString().replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");
  const signed = (amount < 0 ? "-" : "") + s;
  const text = numerals === "arabic" ? toArabicDigits(signed) : signed;
  // Arabic text would move a minus sign, and Arabic digits, to the other side of what is next to them.
  const digits = amount < 0 || numerals === "arabic" ? isolateLtr(text) : text;
  return suffix ? `${digits} ${suffix}` : digits;
}

export function toArabicDigits(s: string): string {
  return s.replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]!);
}
