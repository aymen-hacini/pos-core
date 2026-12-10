import { describe, expect, it } from "vitest";
import { scalar } from "../src/core/db/types";
import { createSale, refundSale, voidSale } from "../src/core/sales";
import { openShift } from "../src/core/shifts";
import {
  casnosEstimate, ceilingStatus, DEFAULT_PROFILE, getTaxProfile, ifuEstimate, latePaymentPenalty, markTaxPaid, projectYear,
  RULES_2026, saveTaxProfile, taxOverview, taxPlan, unmarkTaxPaid, yearTurnover, type TaxProfile, type Turnover,
} from "../src/modules/taxes";
import { barbershop } from "./support/fixture";

const R = RULES_2026;
const t = (goods: number, services: number): Turnover => ({ goods, services, total: goods + services });

describe("tax estimates", () => {
  it("applies 5% to goods and 12% to services in mixed mode, with the 30,000 DA minimum", () => {
    expect(ifuEstimate(R, "mixed", t(1_000_000, 2_000_000))).toMatchObject({ computed: 50_000 + 240_000, due: 290_000 });
    expect(ifuEstimate(R, "services", t(100_000, 100_000))).toMatchObject({ computed: 24_000, minimum: 30_000, due: 30_000 });
    expect(ifuEstimate(R, "goods", t(0, 2_000_000)).due).toBe(100_000);
  });

  it("uses 0.5%, a 10,000 DA minimum and a 5M ceiling for auto-entrepreneurs", () => {
    expect(ifuEstimate(R, "auto", t(0, 2_400_000))).toMatchObject({ computed: 12_000, due: 12_000, ceiling: 5_000_000 });
    expect(ifuEstimate(R, "auto", t(0, 1_000_000)).due).toBe(10_000);
  });

  it("flags the IFU ceiling at 80% and above", () => {
    expect(ceilingStatus(6_000_000, 8_000_000)).toBe("ok");
    expect(ceilingStatus(6_400_000, 8_000_000)).toBe("near");
    expect(ceilingStatus(8_000_001, 8_000_000)).toBe("over");
  });

  it("clamps the CASNOS base between 1x and 20x the annual SNMG", () => {
    expect(casnosEstimate(R, "services", null)).toMatchObject({ base: 288_000, due: 43_200 });
    expect(casnosEstimate(R, "services", 1_000_000).due).toBe(150_000);
    expect(casnosEstimate(R, "services", 99_000_000)).toMatchObject({ base: 5_760_000, due: 864_000 });
    expect(casnosEstimate(R, "auto", 1_000_000)).toMatchObject({ due: 24_000, flat: true });
  });

  it("computes the late-payment penalty: 10%, +3% per extra month, capped at 25%", () => {
    expect(latePaymentPenalty(R, 100_000, "2026-06-30", "2026-06-30")).toBe(0);
    expect(latePaymentPenalty(R, 100_000, "2026-06-30", "2026-07-15")).toBe(10_000);
    expect(latePaymentPenalty(R, 100_000, "2026-06-30", "2026-08-15")).toBe(13_000);
    expect(latePaymentPenalty(R, 100_000, "2026-06-30", "2027-06-30")).toBe(25_000);
  });

  it("projects the year from the days covered since the first sale", () => {
    const p = projectYear(t(0, 100_000), 2026, "2026-12-01", "2026-12-10");
    expect(p.daysCovered).toBe(10);
    expect(p.projected.total).toBe(310_000);
    expect(p.reliable).toBe(false);
    expect(projectYear(t(0, 100_000), 2025, "2025-03-01", "2026-12-10").projected.total).toBe(100_000);
  });

  it("splits the IFU 50/25/25 with the G12 and adds the G12 bis top-up", () => {
    const profile: TaxProfile = { ...DEFAULT_PROFILE, regime: "services", forecasts: { "2026": 2_000_000 } };
    const plan = taxPlan({ rules: R, year: 2026, profile, actual: t(0, 2_200_000), projected: t(0, 2_500_000), today: "2026-05-01", payments: [] });
    expect(plan.ifuForecast.due).toBe(240_000);
    const due = Object.fromEntries(plan.obligations.map((o) => [o.key, o]));
    expect(due.g12).toMatchObject({ due: "2026-09-30", amount: 120_000, status: "upcoming" });
    expect(due.ifu_2).toMatchObject({ due: "2026-09-15", amount: 60_000 });
    expect(due.ifu_3).toMatchObject({ due: "2026-12-15", amount: 60_000 });
    expect(due.casnos).toMatchObject({ due: "2026-06-30", amount: 43_200, status: "upcoming" });
    expect(due.g12bis).toMatchObject({ due: "2027-01-20", amount: 300_000 - 240_000 });
    expect(due.g50ter_1).toBeUndefined();
  });

  it("asks for the minimum in one payment and only a G12 bis for a new taxpayer", () => {
    const small = taxPlan({ rules: R, year: 2027, profile: { ...DEFAULT_PROFILE, regime: "services" }, actual: t(0, 0), projected: t(0, 100_000), today: "2027-01-05", payments: [] });
    expect(small.obligations.find((o) => o.key === "g12")).toMatchObject({ due: "2027-06-30", amount: 30_000 });
    expect(small.obligations.some((o) => o.key === "ifu_2")).toBe(false);

    const fresh = taxPlan({ rules: R, year: 2026, profile: { ...DEFAULT_PROFILE, regime: "services", newTaxpayer: true }, actual: t(0, 500_000), projected: t(0, 1_000_000), today: "2026-12-10", payments: [] });
    expect(fresh.obligations.some((o) => o.key === "g12")).toBe(false);
    expect(fresh.obligations.find((o) => o.key === "g12bis")!.amount).toBe(120_000);
  });

  it("adds quarterly G50 ter and CNAS when there are employees, and marks late items with a penalty", () => {
    const profile: TaxProfile = { ...DEFAULT_PROFILE, regime: "services", hasEmployees: true, monthlyPayroll: 100_000 };
    const plan = taxPlan({ rules: R, year: 2026, profile, actual: t(0, 0), projected: t(0, 0), today: "2026-07-20", payments: [{ obligation: "g50ter_1", amount: 5_000, paid_on: "2026-04-18", reference: "Q1" }] });
    const due = Object.fromEntries(plan.obligations.map((o) => [o.key, o]));
    expect(due.g50ter_1!.status).toBe("paid");
    expect(due.g50ter_2).toMatchObject({ due: "2026-07-20", status: "soon", amount: null });
    expect(due.cnas_1).toMatchObject({ amount: 103_500, status: "late", penalty: 0 });
    expect(due.das!.due).toBe("2027-01-31");
    expect(due.casnos!.status).toBe("late");

    const late = taxPlan({ rules: R, year: 2026, profile: { ...DEFAULT_PROFILE, regime: "services", forecasts: { "2026": 1_000_000 } }, actual: t(0, 0), projected: t(0, 0), today: "2026-10-20", payments: [] });
    expect(late.obligations.find((o) => o.key === "g12")).toMatchObject({ amount: 60_000, status: "late", penalty: 6_000 });
  });
});

describe("taxes module", () => {
  it("is on for new shops and owner-only by default", async () => {
    const { db } = await barbershop();
    expect(await scalar(db, "SELECT enabled FROM module_setting WHERE module_key = 'taxes'")).toBe(1);
    expect(await scalar(db, "SELECT allowed FROM permission WHERE role = 'manager' AND action = 'taxes.view'")).toBe(0);
  });

  it("reads the year's turnover from sales, net of refunds and voids, split by item kind", async () => {
    const { ctx, cashier, owner, byFr, barberA } = await barbershop();
    await openShift(ctx, cashier, 0);
    const cut = byFr("Coupe homme"); // service 400
    const gel = byFr("Gel coiffant"); // product 350
    const a = await createSale(ctx, cashier, { lines: [{ itemId: cut.id, qty: 2, staffId: barberA }, { itemId: gel.id, qty: 2 }], payments: [{ method: "cash", amount: 1500 }] });
    const b = await createSale(ctx, cashier, { lines: [{ itemId: cut.id, qty: 1, staffId: barberA }], payments: [{ method: "cash", amount: 400 }] });
    await voidSale(ctx, owner, b.id, "erreur");
    const line = await scalar<string>(ctx.db, "SELECT id FROM sale_line WHERE sale_id = ? AND kind_snapshot = 'product'", [a.id]);
    await refundSale(ctx, owner, { saleId: a.id, lines: [{ saleLineId: line, qty: 1 }], method: "cash", reason: "retour" });
    const turnover = await yearTurnover(ctx, 2026);
    expect(turnover).toMatchObject({ total: 1150, goods: 350, services: 800 });
  });

  it("saves the profile, tracks payments, and audits both", async () => {
    const { ctx, owner, cashier, db } = await barbershop();
    await saveTaxProfile(ctx, owner, { ...(await getTaxProfile(ctx)), regime: "services", casnosIncome: 500_000 });
    expect((await getTaxProfile(ctx)).regime).toBe("services");
    await expect(saveTaxProfile(ctx, cashier, DEFAULT_PROFILE)).rejects.toMatchObject({ code: "forbidden" });

    await markTaxPaid(ctx, owner, { year: 2026, obligation: "casnos", amount: 75_000, paidOn: "2026-06-20", reference: "R-12" });
    let o = await taxOverview(ctx, 2026);
    expect(o.plan.casnos.due).toBe(75_000);
    expect(o.plan.obligations.find((x) => x.key === "casnos")).toMatchObject({ status: "paid", payment: { amount: 75_000, reference: "R-12" } });

    await unmarkTaxPaid(ctx, owner, 2026, "casnos");
    o = await taxOverview(ctx, 2026);
    expect(o.plan.obligations.find((x) => x.key === "casnos")!.status).toBe("late");
    expect(await scalar(db, "SELECT COUNT(*) FROM audit_log WHERE action LIKE 'taxes.%'")).toBe(3);
  });
});
