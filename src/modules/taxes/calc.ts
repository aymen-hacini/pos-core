/**
 * Pure tax estimates: no database, no clock. Amounts are integer dinars and
 * dates are YYYY-MM-DD strings, like the rest of the app.
 */
import type { IfuRegime, TaxRules } from "./rules";

export interface Turnover {
  goods: number;
  services: number;
  total: number;
}

export interface TaxProfile {
  regime: IfuRegime;
  /** First year of activity: no G12, everything is paid with the G12 bis. */
  newTaxpayer: boolean;
  /** Pay the whole IFU with the G12 instead of 50/25/25. */
  payInFull: boolean;
  hasEmployees: boolean;
  /** Income declared to CASNOS; null means the minimum base. */
  casnosIncome: number | null;
  /** Gross monthly payroll, for the CNAS estimate. */
  monthlyPayroll: number | null;
  /** G12 forecast turnover per year; missing means use the projection. */
  forecasts: Record<string, number>;
}

export const DEFAULT_PROFILE: TaxProfile = {
  regime: "mixed",
  newTaxpayer: false,
  payInFull: false,
  hasEmployees: false,
  casnosIncome: null,
  monthlyPayroll: null,
  forecasts: {},
};

const pct = (amount: number, percent: number) => Math.round((amount * percent) / 100);

/** Splits a total between goods and services in the same ratio as `like`. With no history, it is all services (the higher rate). */
export function splitLike(total: number, like: Turnover): Turnover {
  const known = like.goods + like.services;
  const goods = known > 0 ? Math.round((total * like.goods) / known) : 0;
  return { goods, services: total - goods, total };
}

export interface IfuEstimate {
  computed: number;
  minimum: number;
  due: number;
  ceiling: number;
  /** Turnover taxed at each rate (percent -> amount). */
  lines: { rate: number; base: number; tax: number }[];
}

export function ifuEstimate(rules: TaxRules, regime: IfuRegime, t: Turnover): IfuEstimate {
  const r = rules.ifu;
  let lines: IfuEstimate["lines"];
  if (regime === "auto") lines = [{ rate: r.rateAuto, base: t.total, tax: 0 }];
  else if (regime === "goods") lines = [{ rate: r.rateGoods, base: t.total, tax: 0 }];
  else if (regime === "services") lines = [{ rate: r.rateServices, base: t.total, tax: 0 }];
  else lines = [{ rate: r.rateGoods, base: t.goods, tax: 0 }, { rate: r.rateServices, base: t.services, tax: 0 }];
  lines = lines.map((l) => ({ ...l, tax: pct(Math.max(0, l.base), l.rate) }));
  const computed = lines.reduce((s, l) => s + l.tax, 0);
  const minimum = regime === "auto" ? r.autoMinimum : r.minimum;
  return { computed, minimum, due: Math.max(computed, minimum), ceiling: regime === "auto" ? r.autoCeiling : r.ceiling, lines };
}

export type CeilingStatus = "ok" | "near" | "over";

export function ceilingStatus(turnover: number, ceiling: number): CeilingStatus {
  if (turnover > ceiling) return "over";
  if (turnover >= ceiling * 0.8) return "near";
  return "ok";
}

export interface CasnosEstimate {
  base: number;
  minBase: number;
  maxBase: number;
  due: number;
  flat: boolean;
}

export function casnosEstimate(rules: TaxRules, regime: IfuRegime, declaredIncome: number | null): CasnosEstimate {
  const c = rules.casnos;
  const minBase = c.snmgMonthly * 12;
  const maxBase = minBase * c.maxMultiple;
  if (regime === "auto") return { base: 0, minBase, maxBase, due: c.autoFlat, flat: true };
  const base = Math.min(maxBase, Math.max(minBase, declaredIncome ?? 0));
  return { base, minBase, maxBase, due: pct(base, c.rate), flat: false };
}

export interface CnasEstimate {
  employer: number;
  employee: number;
  socialWorks: number;
  monthly: number;
  quarterly: number;
}

export function cnasEstimate(rules: TaxRules, monthlyPayroll: number): CnasEstimate {
  const employer = pct(monthlyPayroll, rules.cnas.employer);
  const employee = pct(monthlyPayroll, rules.cnas.employee);
  const socialWorks = pct(monthlyPayroll, rules.cnas.socialWorks);
  const monthly = employer + employee + socialWorks;
  return { employer, employee, socialWorks, monthly, quarterly: monthly * 3 };
}

// ---- dates ------------------------------------------------------------------

function parse(d: string): number {
  const [y, m, day] = d.split("-").map(Number);
  return Date.UTC(y!, m! - 1, day!);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((parse(to) - parse(from)) / 86_400_000);
}

/** Late-payment penalty: 10% from the day after the due date, +3% per extra month or part, capped at 25%. */
export function latePaymentPenalty(rules: TaxRules, amount: number, due: string, today: string): number {
  const days = daysBetween(due, today);
  if (days <= 0 || amount <= 0) return 0;
  const p = rules.penalties;
  const extraMonths = days <= 30 ? 0 : Math.ceil((days - 30) / 30);
  return pct(amount, Math.min(p.latePaymentCap, p.latePaymentFirst + p.latePaymentMonthly * extraMonths));
}

/** Full-year projection from the days covered so far. */
export function projectYear(actual: Turnover, year: number, firstDay: string | null, today: string): { projected: Turnover; daysCovered: number; reliable: boolean } {
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  if (today > end || !firstDay) return { projected: actual, daysCovered: firstDay ? daysBetween(firstDay > start ? firstDay : start, end) + 1 : 0, reliable: today > end };
  if (today < start) return { projected: actual, daysCovered: 0, reliable: false };
  const from = firstDay > start ? firstDay : start;
  const covered = daysBetween(from, today) + 1;
  const toYearEnd = daysBetween(from, end) + 1;
  const factor = covered > 0 ? toYearEnd / covered : 1;
  const total = Math.round(actual.total * factor);
  return { projected: splitLike(total, actual), daysCovered: covered, reliable: covered >= 60 };
}

// ---- calendar ---------------------------------------------------------------

export type ObligationKey =
  | "g12" | "ifu_2" | "ifu_3" | "g12bis" | "casnos"
  | "g50ter_1" | "g50ter_2" | "g50ter_3" | "g50ter_4"
  | "cnas_1" | "cnas_2" | "cnas_3" | "cnas_4" | "das";

export interface Payment {
  obligation: string;
  amount: number;
  paid_on: string;
  reference: string;
}

export interface Obligation {
  key: ObligationKey;
  /** Form or body: G12, G12 bis, CASNOS, G50 ter, CNAS, DAS. */
  form: string;
  due: string;
  /** Estimated amount; null when the app cannot estimate it (IRG on salaries, a declaration only). */
  amount: number | null;
  status: "paid" | "late" | "soon" | "upcoming";
  payment: Payment | null;
  penalty: number;
}

export interface TaxPlanInput {
  rules: TaxRules;
  year: number;
  profile: TaxProfile;
  actual: Turnover;
  projected: Turnover;
  today: string;
  payments: Payment[];
}

export interface TaxPlan {
  forecast: Turnover;
  forecastIsProjection: boolean;
  ifuForecast: IfuEstimate;
  ifuActual: IfuEstimate;
  ifuProjected: IfuEstimate;
  /** What the G12 bis will add (or the whole IFU for a new taxpayer), from the projection. */
  g12bisDue: number;
  ceiling: CeilingStatus;
  casnos: CasnosEstimate;
  cnas: CnasEstimate | null;
  obligations: Obligation[];
  /** IFU + CASNOS (+ CNAS) for the year, per month: what to set aside. */
  monthlySetAside: number;
}

export function taxPlan(input: TaxPlanInput): TaxPlan {
  const { rules, year, profile, actual, projected, today, payments } = input;
  const d = rules.deadlines;
  const next = year + 1;
  const forecastTotal = profile.forecasts[String(year)];
  const forecastIsProjection = forecastTotal === undefined;
  const forecast = forecastIsProjection ? projected : splitLike(forecastTotal, actual.total ? actual : projected);
  const ifuForecast = ifuEstimate(rules, profile.regime, forecast);
  const ifuActual = ifuEstimate(rules, profile.regime, actual);
  const ifuProjected = ifuEstimate(rules, profile.regime, projected);
  const paidSoFar = profile.newTaxpayer ? 0 : ifuForecast.due;
  const g12bisDue = Math.max(0, ifuProjected.due - paidSoFar);
  const casnos = casnosEstimate(rules, profile.regime, profile.casnosIncome);
  const cnas = profile.hasEmployees && profile.monthlyPayroll ? cnasEstimate(rules, profile.monthlyPayroll) : null;

  const rows: Omit<Obligation, "status" | "payment" | "penalty">[] = [];
  if (!profile.newTaxpayer) {
    const g12Due = rules.overrides[year]?.g12 ?? `${year}-${d.g12}`;
    const inFull = profile.payInFull || ifuForecast.due <= ifuForecast.minimum;
    const [a, b] = rules.ifu.installments;
    const first = inFull ? ifuForecast.due : pct(ifuForecast.due, a);
    rows.push({ key: "g12", form: "G12", due: g12Due, amount: first });
    if (!inFull) {
      const second = pct(ifuForecast.due, b);
      rows.push({ key: "ifu_2", form: "IFU", due: `${year}-${d.installment2}`, amount: second });
      rows.push({ key: "ifu_3", form: "IFU", due: `${year}-${d.installment3}`, amount: ifuForecast.due - first - second });
    }
  }
  rows.push({ key: "casnos", form: "CASNOS", due: `${year}-${d.casnos}`, amount: casnos.due });
  if (profile.hasEmployees) {
    const quarterEnds = [`${year}-04`, `${year}-07`, `${year}-10`, `${next}-01`];
    quarterEnds.forEach((ym, i) => {
      const q = (i + 1) as 1 | 2 | 3 | 4;
      rows.push({ key: `g50ter_${q}`, form: "G50 ter", due: `${ym}-${String(d.g50terDay).padStart(2, "0")}`, amount: null });
      rows.push({ key: `cnas_${q}`, form: "CNAS", due: `${ym}-${String(d.cnasDay).padStart(2, "0")}`, amount: cnas ? cnas.quarterly : null });
    });
    rows.push({ key: "das", form: "DAS", due: `${next}-${d.dasNextYear}`, amount: null });
  }
  rows.push({ key: "g12bis", form: "G12 bis", due: `${next}-${d.g12bisNextYear}`, amount: g12bisDue });

  const byKey = new Map(payments.map((p) => [p.obligation, p]));
  const obligations = rows
    .map((r): Obligation => {
      const payment = byKey.get(r.key) ?? null;
      const days = daysBetween(today, r.due);
      const status = payment ? "paid" : days < 0 ? "late" : days <= 30 ? "soon" : "upcoming";
      // The DGI late-payment scale only applies to IFU; CASNOS and CNAS have their own surcharges, not estimated here.
      const isIfu = r.key === "g12" || r.key === "g12bis" || r.key.startsWith("ifu_");
      const penalty = status === "late" && isIfu && r.amount ? latePaymentPenalty(rules, r.amount, r.due, today) : 0;
      return { ...r, status, payment, penalty };
    })
    .sort((a, b) => a.due.localeCompare(b.due));

  const yearly = ifuForecast.due + g12bisDue + casnos.due + (cnas ? cnas.monthly * 12 : 0);
  return {
    forecast,
    forecastIsProjection,
    ifuForecast,
    ifuActual,
    ifuProjected,
    g12bisDue,
    ceiling: ceilingStatus(projected.total, ifuProjected.ceiling),
    casnos,
    cnas,
    obligations,
    monthlySetAside: Math.round(yearly / 12),
  };
}
