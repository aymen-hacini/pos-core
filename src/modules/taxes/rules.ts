/**
 * Algerian tax and social-contribution rules for small merchants (IFU regime).
 *
 * Every figure the Taxes screen uses lives here, so updating for a new finance
 * law is one edit. Sources (checked December 2026):
 *  - IFU rates, ceiling and minimum: CIDTA art. 282 ter, 282 sexies, 365 bis
 *    (finance laws 2023 art. 51, 2024, 2025 art. 29; LF 2026 left them unchanged).
 *  - Instalments 50/25/25: CIDTA art. 365. G12 due 30 June (CPF art. 1),
 *    G12 bis due 20 January N+1 (CIDTA art. 282 quater). 2026: G12 extended
 *    to 30 September by DGI notice of 19 July 2026.
 *  - Penalties: CIDTA art. 282 nonies (late filing), art. 402-1 (late payment).
 *  - CASNOS: 15% of declared income, base between 1x and 20x the annual SNMG
 *    (SNMG 24,000 DA/month); auto-entrepreneur flat 24,000 DA; due before 1 July.
 *  - CNAS on salaries: 25% employer, 9% employee, 0.5% social works.
 *
 * These are estimates for planning, not tax advice. The tax office (CPI /
 * recette des impôts), CASNOS or an accountant has the final word.
 */

export type IfuRegime = "goods" | "services" | "mixed" | "auto";

export interface TaxRules {
  /** The year these figures were checked for. */
  year: number;
  checkedOn: string;
  ifu: {
    /** Annual turnover ceiling for IFU (above it: real regime). */
    ceiling: number;
    autoCeiling: number;
    /** Percent of turnover. */
    rateGoods: number;
    rateServices: number;
    rateAuto: number;
    minimum: number;
    autoMinimum: number;
    /** Percent of the yearly IFU paid at each instalment (G12, September, December). */
    installments: [number, number, number];
  };
  casnos: { rate: number; snmgMonthly: number; maxMultiple: number; autoFlat: number };
  cnas: { employer: number; employee: number; socialWorks: number };
  /** MM-DD in the tax year unless the key ends with NextYear. */
  deadlines: {
    g12: string;
    installment2: string;
    installment3: string;
    casnos: string;
    g12bisNextYear: string;
    dasNextYear: string;
    /** Day of the month after each quarter. */
    g50terDay: number;
    cnasDay: number;
  };
  /** Full-date overrides for one year, e.g. a DGI extension. */
  overrides: Record<number, Partial<Record<"g12", string>>>;
  penalties: {
    /** Surcharge on late G12 / G12 bis by months late: <=1, <=2, more. */
    lateFiling: [number, number, number];
    latePaymentFirst: number;
    latePaymentMonthly: number;
    latePaymentCap: number;
  };
}

export const RULES_2026: TaxRules = {
  year: 2026,
  checkedOn: "2026-12-10",
  ifu: {
    ceiling: 8_000_000,
    autoCeiling: 5_000_000,
    rateGoods: 5,
    rateServices: 12,
    rateAuto: 0.5,
    minimum: 30_000,
    autoMinimum: 10_000,
    installments: [50, 25, 25],
  },
  casnos: { rate: 15, snmgMonthly: 24_000, maxMultiple: 20, autoFlat: 24_000 },
  cnas: { employer: 25, employee: 9, socialWorks: 0.5 },
  deadlines: {
    g12: "06-30",
    installment2: "09-15",
    installment3: "12-15",
    casnos: "06-30",
    g12bisNextYear: "01-20",
    dasNextYear: "01-31",
    g50terDay: 20,
    cnasDay: 30,
  },
  overrides: { 2026: { g12: "2026-09-30" } },
  penalties: { lateFiling: [10, 20, 25], latePaymentFirst: 10, latePaymentMonthly: 3, latePaymentCap: 25 },
};

/** The rules to use for a tax year. Only one set is maintained; the screen says which year it was checked for. */
export function rulesFor(_year: number): TaxRules {
  return RULES_2026;
}
