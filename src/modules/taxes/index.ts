/**
 * Taxes module: helps the owner estimate what an IFU merchant owes (IFU, CASNOS,
 * CNAS) from the shop's own sales, and keeps a calendar of the declarations
 * (G12, G12 bis, G50 ter, DAS) with a "paid" mark for each.
 *
 * Nothing here files anything or talks to the DGI. Figures are estimates.
 */
import { audit } from "../../core/audit";
import type { PosContext } from "../../core/context";
import { one } from "../../core/db/types";
import type { ModuleManifest } from "../../core/modules";
import { requirePermission, type Actor } from "../../core/permissions";
import { getSetting, setSetting } from "../../core/shop";
import { assert, assertInt, isoNow, localDate, newId } from "../../core/util";
import { DEFAULT_PROFILE, projectYear, taxPlan, type ObligationKey, type Payment, type TaxPlan, type TaxProfile, type Turnover } from "./calc";
import { rulesFor, type TaxRules } from "./rules";

export * from "./calc";
export * from "./rules";

export const TAXES_KEY = "taxes";
export const TAXES_VIEW = "taxes.view";
const PROFILE_SETTING = "taxes.profile";

const SCHEMA = /* sql */ `
CREATE TABLE tax_payment (
  id TEXT PRIMARY KEY,
  year INTEGER NOT NULL,
  obligation TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  paid_on TEXT NOT NULL,
  reference TEXT NOT NULL DEFAULT '',
  staff_id TEXT REFERENCES staff(id),
  created_at TEXT NOT NULL,
  UNIQUE (year, obligation)
);
-- Shops set up before this module existed get it switched on.
INSERT OR IGNORE INTO module_setting (module_key, enabled, config_json, updated_at)
  SELECT 'taxes', 1, '{}', strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE EXISTS (SELECT 1 FROM shop);
`;

export const taxesModule: ModuleManifest = {
  key: TAXES_KEY,
  migrations: [{ id: "taxes/0001", sql: SCHEMA }],
  // Owner only by default; the owner can open it to managers in Staff > Permissions.
  permissions: [{ action: TAXES_VIEW, roles: [] }],
};

export async function getTaxProfile(ctx: PosContext): Promise<TaxProfile> {
  const saved = await getSetting<Partial<TaxProfile>>(ctx, PROFILE_SETTING, {});
  return { ...DEFAULT_PROFILE, ...saved, forecasts: { ...(saved.forecasts ?? {}) } };
}

export async function saveTaxProfile(ctx: PosContext, actor: Actor, profile: TaxProfile): Promise<void> {
  await requirePermission(ctx.db, actor, TAXES_VIEW);
  assert(["goods", "services", "mixed", "auto"].includes(profile.regime), "invalid_regime");
  for (const v of [profile.casnosIncome, profile.monthlyPayroll, ...Object.values(profile.forecasts)]) {
    if (v !== null) { assertInt(v); assert(v >= 0, "invalid_amount"); }
  }
  const before = await getTaxProfile(ctx);
  await setSetting(ctx, PROFILE_SETTING, profile);
  await audit(ctx.db, { staffId: actor.id, action: "taxes.profile", entity: "setting", entityId: PROFILE_SETTING, before, after: profile, now: isoNow(ctx.clock) });
}

/**
 * Turnover recorded by the POS for a calendar year: completed sales minus
 * refunds, voided sales excluded, split goods/services by item kind.
 * Cart discounts and rounding are spread in proportion.
 */
export async function yearTurnover(ctx: PosContext, year: number): Promise<Turnover & { firstDay: string | null }> {
  const r = await one<{ net: number; goods: number; services: number; first_day: string | null }>(
    ctx.db,
    `SELECT COALESCE(SUM(s.total), 0) AS net,
       COALESCE(SUM((SELECT SUM(line_total) FROM sale_line WHERE sale_id = s.id AND kind_snapshot = 'product')), 0) AS goods,
       COALESCE(SUM((SELECT SUM(line_total) FROM sale_line WHERE sale_id = s.id AND kind_snapshot = 'service')), 0) AS services,
       MIN(s.business_date) AS first_day
     FROM sale s WHERE s.business_date BETWEEN ? AND ? AND s.status <> 'voided'`,
    [`${year}-01-01`, `${year}-12-31`],
  );
  const net = r!.net;
  const known = r!.goods + r!.services;
  const goods = known > 0 ? Math.round((net * r!.goods) / known) : 0;
  return { total: net, goods, services: net - goods, firstDay: r!.first_day };
}

export async function listTaxPayments(ctx: PosContext, year: number): Promise<Payment[]> {
  return ctx.db.select<Payment>("SELECT obligation, amount, paid_on, reference FROM tax_payment WHERE year = ? ORDER BY paid_on", [year]);
}

export async function markTaxPaid(
  ctx: PosContext,
  actor: Actor,
  input: { year: number; obligation: ObligationKey; amount: number; paidOn: string; reference?: string },
): Promise<void> {
  await requirePermission(ctx.db, actor, TAXES_VIEW);
  assertInt(input.year);
  assertInt(input.amount);
  assert(input.amount >= 0, "invalid_amount");
  assert(/^\d{4}-\d{2}-\d{2}$/.test(input.paidOn), "invalid_date");
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    await tx.execute(
      `INSERT INTO tax_payment (id, year, obligation, amount, paid_on, reference, staff_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(year, obligation) DO UPDATE SET amount = excluded.amount, paid_on = excluded.paid_on, reference = excluded.reference, staff_id = excluded.staff_id`,
      [newId(), input.year, input.obligation, input.amount, input.paidOn, input.reference?.trim() ?? "", actor.id, now],
    );
    await audit(tx, { staffId: actor.id, action: "taxes.paid", entity: "tax_payment", entityId: `${input.year}/${input.obligation}`, after: input, now });
  });
}

export async function unmarkTaxPaid(ctx: PosContext, actor: Actor, year: number, obligation: ObligationKey): Promise<void> {
  await requirePermission(ctx.db, actor, TAXES_VIEW);
  const now = isoNow(ctx.clock);
  await ctx.db.transaction(async (tx) => {
    const before = await one(tx, "SELECT amount, paid_on, reference FROM tax_payment WHERE year = ? AND obligation = ?", [year, obligation]);
    await tx.execute("DELETE FROM tax_payment WHERE year = ? AND obligation = ?", [year, obligation]);
    await audit(tx, { staffId: actor.id, action: "taxes.unpaid", entity: "tax_payment", entityId: `${year}/${obligation}`, before, now });
  });
}

export interface TaxOverview {
  year: number;
  rules: TaxRules;
  profile: TaxProfile;
  actual: Turnover;
  projected: Turnover;
  daysCovered: number;
  projectionReliable: boolean;
  plan: TaxPlan;
}

/** Everything the Taxes screen shows for one year. */
export async function taxOverview(ctx: PosContext, year: number, profileOverride?: TaxProfile): Promise<TaxOverview> {
  const rules = rulesFor(year);
  const profile = profileOverride ?? (await getTaxProfile(ctx));
  const today = localDate(ctx.clock.now());
  const { firstDay, ...actual } = await yearTurnover(ctx, year);
  const { projected, daysCovered, reliable } = projectYear(actual, year, firstDay, today);
  const payments = await listTaxPayments(ctx, year);
  const plan = taxPlan({ rules, year, profile, actual, projected, today, payments });
  return { year, rules, profile, actual, projected, daysCovered, projectionReliable: reliable, plan };
}
