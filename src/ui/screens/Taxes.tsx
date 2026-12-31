import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  markTaxPaid, saveTaxProfile, taxOverview, unmarkTaxPaid, type IfuRegime, type Obligation, type TaxOverview, type TaxProfile,
} from "../../modules/taxes";
import { attempt, Badge, Button, Card, cx, Field, Input, Modal, MoneyInput, Page, Select, Stat, Table, today, Toggle, useLoad, useMoney } from "../components/kit";
import { actor, ctx } from "../store";

const STATUS_TONE: Record<Obligation["status"], "green" | "red" | "amber" | "slate"> = { paid: "green", late: "red", soon: "amber", upcoming: "slate" };
const FORMS = ["g8", "g12", "g12bis", "g50", "g50ter", "casnos", "cnas", "das"] as const;
const REGIMES: IfuRegime[] = ["mixed", "goods", "services", "auto"];

function fmtDate(d: string) {
  const [y, m, day] = d.split("-");
  return `${day}/${m}/${y}`;
}

export function Taxes() {
  const { t } = useTranslation();
  const money = useMoney();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [draft, setDraft] = useState<TaxProfile | null>(null);
  const [data, reload] = useLoad(() => taxOverview(ctx(), year, draft ?? undefined), [year, draft]);
  const [paying, setPaying] = useState<Obligation | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => { if (data && !draft) setDraft(data.profile); }, [data, draft]);

  const edit = (patch: Partial<TaxProfile>) => { setDraft((p) => ({ ...(p ?? data!.profile), ...patch })); setDirty(true); };
  const save = async () => {
    if (draft && (await attempt(() => saveTaxProfile(ctx(), actor(), draft), t("common.saved")))) setDirty(false);
  };

  return (
    <Page
      title={t("taxes.title")}
      actions={
        <>
          {dirty && <Button variant="primary" onClick={save}>{t("taxes.saveProfile")}</Button>}
          <Select value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {[thisYear + 1, thisYear, thisYear - 1, thisYear - 2].map((y) => <option key={y} value={y}>{y}</option>)}
          </Select>
        </>
      }
    >
      <div role="note" className="mb-4 rounded-[var(--radius-box)] bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200">
        <p className="font-bold">{t("taxes.disclaimerTitle")}</p>
        <p className="mt-1">{t("taxes.disclaimer", { date: data ? fmtDate(data.rules.checkedOn) : "…" })}</p>
        {data && data.rules.year !== year && <p className="mt-1 font-semibold">{t("taxes.otherYear", { year: data.rules.year })}</p>}
      </div>

      {!data || !draft ? <p className="text-muted">{t("app.loading")}</p> : <Body data={data} profile={draft} edit={edit} money={money} onPay={setPaying} reload={reload} />}

      {paying && data && (
        <PayDialog year={year} obligation={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); reload(); }} />
      )}
    </Page>
  );
}

function Body({ data, profile, edit, money, onPay, reload }: {
  data: TaxOverview; profile: TaxProfile; edit: (p: Partial<TaxProfile>) => void; money: (n: number) => string;
  onPay: (o: Obligation) => void; reload: () => void;
}) {
  const { t } = useTranslation();
  const { plan, rules, year } = data;
  const ceiling = plan.ifuProjected.ceiling;
  const share = Math.min(100, Math.round((data.projected.total / ceiling) * 100));
  const forecastValue = profile.forecasts[String(year)] ?? null;
  const setForecast = (v: number | null) => {
    const forecasts = { ...profile.forecasts };
    if (v === null) delete forecasts[String(year)]; else forecasts[String(year)] = v;
    edit({ forecasts });
  };
  const unpay = async (o: Obligation) => {
    if (await attempt(() => unmarkTaxPaid(ctx(), actor(), year, o.key))) reload();
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("taxes.turnoverSoFar", { year })} value={money(data.actual.total)} />
        <Stat label={t("taxes.turnoverProjected")} value={money(data.projected.total)} />
        <Stat label={t("taxes.totalIfuCasnos")} value={money(plan.ifuForecast.due + plan.g12bisDue + plan.casnos.due)} tone="money" />
        <Stat label={t("taxes.setAside")} value={money(plan.monthlySetAside)} />
      </div>
      {!data.projectionReliable && data.actual.total > 0 && <p className="text-sm text-muted">{t("taxes.projectionShort", { days: data.daysCovered })}</p>}

      <div className={cx("rounded-[var(--radius-box)] bg-white p-4 ring-1", plan.ceiling === "over" ? "ring-rose-300" : plan.ceiling === "near" ? "ring-amber-300" : "ring-line")}>
        <div className="mb-2 flex justify-between text-sm">
          <span className="font-semibold">{t("taxes.ceiling", { amount: money(ceiling) })}</span>
          <span className="num">{share}%</span>
        </div>
        <div className="h-2.5 overflow-hidden rounded-full bg-surface">
          <div className={cx("h-full rounded-full", plan.ceiling === "over" ? "bg-rose-600" : plan.ceiling === "near" ? "bg-amber-500" : "bg-brand-600")} style={{ width: `${share}%` }} />
        </div>
        {plan.ceiling !== "ok" && <p className={cx("mt-2 text-sm", plan.ceiling === "over" ? "text-rose-700" : "text-amber-800")}>{t(`taxes.ceilingStatus.${plan.ceiling}`)}</p>}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title={t("taxes.profile")}>
          <div className="space-y-3">
            <Field label={t("taxes.regime")} hint={t(`taxes.regimeHint.${profile.regime}`)}>
              <Select value={profile.regime} onChange={(e) => edit({ regime: e.target.value as IfuRegime })}>
                {REGIMES.map((r) => <option key={r} value={r}>{t(`taxes.regimes.${r}`)}</option>)}
              </Select>
            </Field>
            <Toggle checked={profile.newTaxpayer} onChange={(v) => edit({ newTaxpayer: v })} label={t("taxes.newTaxpayer")} />
            {!profile.newTaxpayer && <Toggle checked={profile.payInFull} onChange={(v) => edit({ payInFull: v })} label={t("taxes.payInFull")} />}
            <Toggle checked={profile.hasEmployees} onChange={(v) => edit({ hasEmployees: v })} label={t("taxes.hasEmployees")} />
            {profile.regime !== "auto" && (
              <Field label={t("taxes.casnosIncome")} hint={t("taxes.casnosIncomeHint", { min: money(plan.casnos.minBase), max: money(plan.casnos.maxBase) })}>
                <MoneyInput value={profile.casnosIncome} placeholder={String(plan.casnos.minBase)} onChange={(v) => edit({ casnosIncome: v })} />
              </Field>
            )}
            {profile.hasEmployees && (
              <Field label={t("taxes.monthlyPayroll")} hint={t("taxes.monthlyPayrollHint")}>
                <MoneyInput value={profile.monthlyPayroll} onChange={(v) => edit({ monthlyPayroll: v })} />
              </Field>
            )}
          </div>
        </Card>

        <Card title={t("taxes.ifu")}>
          <div className="space-y-3">
            {!profile.newTaxpayer && (
              <Field label={t("taxes.forecast")} hint={t("taxes.forecastHint")}>
                <div className="flex gap-2">
                  <MoneyInput value={forecastValue} placeholder={String(data.projected.total)} onChange={setForecast} />
                  {forecastValue !== null && <Button onClick={() => setForecast(null)}>{t("taxes.useProjection")}</Button>}
                </div>
              </Field>
            )}
            <table className="w-full text-sm">
              <thead className="text-muted">
                <tr><th className="py-1 text-start font-semibold">{t("taxes.base")}</th><th className="text-center font-semibold">{t("taxes.rate")}</th><th className="text-end font-semibold">{t("taxes.tax")}</th></tr>
              </thead>
              <tbody>
                {(profile.newTaxpayer ? plan.ifuProjected : plan.ifuForecast).lines.map((l) => (
                  <tr key={l.rate} className="border-t border-line/70">
                    <td className="num py-1.5">{money(l.base)}</td>
                    <td className="num text-center">{l.rate}%</td>
                    <td className="num text-end rtl:text-left">{money(l.tax)}</td>
                  </tr>
                ))}
                <tr className="border-t border-line/70 text-muted">
                  <td className="py-1.5" colSpan={2}>{t("taxes.minimum")}</td>
                  <td className="num text-end rtl:text-left">{money(plan.ifuForecast.minimum)}</td>
                </tr>
                <tr className="border-t-2 border-line font-bold">
                  <td className="py-1.5" colSpan={2}>{profile.newTaxpayer ? t("taxes.ifuDueG12bis") : t("taxes.ifuDueG12")}</td>
                  <td className="num text-end rtl:text-left">{money(profile.newTaxpayer ? plan.ifuProjected.due : plan.ifuForecast.due)}</td>
                </tr>
              </tbody>
            </table>
            {!profile.newTaxpayer && (
              <p className="text-sm text-muted">
                {plan.g12bisDue > 0 ? t("taxes.topUp", { amount: money(plan.g12bisDue) }) : t("taxes.noTopUp")}
              </p>
            )}
            <div className="rounded-xl bg-surface p-3 text-sm">
              <span className="me-2 font-semibold">{t("taxes.casnos")}</span>
              <span className="num">{money(plan.casnos.due)}</span>
              <span className="text-muted"> · {plan.casnos.flat ? t("taxes.casnosFlat") : t("taxes.casnosRate", { rate: rules.casnos.rate, base: money(plan.casnos.base) })}</span>
              {plan.cnas && (
                <div className="mt-1">
                  <span className="me-2 font-semibold">{t("taxes.cnas")}</span>
                  <span className="num">{money(plan.cnas.monthly)}</span>
                  <span className="text-muted"> {t("taxes.cnasDetail", { employer: money(plan.cnas.employer), employee: money(plan.cnas.employee) })}</span>
                </div>
              )}
            </div>
          </div>
        </Card>
      </div>

      <Card title={t("taxes.calendar")}>
        <Table head={[t("taxes.form"), t("taxes.what"), t("taxes.due"), t("common.amount"), t("common.status"), ""]}>
          {plan.obligations.map((o) => (
            <tr key={o.key} className="hover:bg-surface">
              <td className="px-3 py-2 font-bold whitespace-nowrap">{o.form}</td>
              <td className="px-3 py-2">{t(`taxes.obligations.${o.key.replace(/_\d$/, "")}`, { q: o.key.slice(-1) })}</td>
              <td className="num px-3 py-2 whitespace-nowrap">{fmtDate(o.due)}</td>
              <td className="num px-3 py-2 whitespace-nowrap">
                {o.payment ? money(o.payment.amount) : o.amount === null ? <span className="text-muted">{t("taxes.notEstimated")}</span> : money(o.amount)}
                {o.penalty > 0 && <div className="text-xs text-rose-700">{t("taxes.penalty", { amount: money(o.penalty) })}</div>}
              </td>
              <td className="px-3 py-2">
                <Badge tone={STATUS_TONE[o.status]}>{t(`taxes.status.${o.status}`)}</Badge>
                {o.payment && <div className="num mt-0.5 text-xs text-muted">{fmtDate(o.payment.paid_on)}{o.payment.reference && ` · ${o.payment.reference}`}</div>}
              </td>
              <td className="px-3 py-2 text-end">
                {o.payment
                  ? <Button size="sm" variant="ghost" onClick={() => unpay(o)}>{t("taxes.unmark")}</Button>
                  : <Button size="sm" onClick={() => onPay(o)}>{t("taxes.markPaid")}</Button>}
              </td>
            </tr>
          ))}
        </Table>
        <p className="mt-2 text-xs text-muted">{t("taxes.penaltyNote", { first: rules.penalties.latePaymentFirst, monthly: rules.penalties.latePaymentMonthly, cap: rules.penalties.latePaymentCap })}</p>
      </Card>

      <Card title={t("taxes.formsGuide")}>
        <dl className="grid gap-3 md:grid-cols-2">
          {FORMS.map((f) => (
            <div key={f} className="rounded-xl bg-surface p-3">
              <dt className="font-bold">{t(`taxes.forms.${f}.name`)}</dt>
              <dd className="mt-1 text-sm text-muted">{t(`taxes.forms.${f}.text`)}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card title={t("taxes.rules", { year: rules.year })}>
        <ul className="grid gap-x-6 gap-y-1 text-sm md:grid-cols-2">
          <li>{t("taxes.ruleLines.ifuRates", { goods: rules.ifu.rateGoods, services: rules.ifu.rateServices, auto: rules.ifu.rateAuto })}</li>
          <li>{t("taxes.ruleLines.ifuCeiling", { ceiling: money(rules.ifu.ceiling), auto: money(rules.ifu.autoCeiling) })}</li>
          <li>{t("taxes.ruleLines.ifuMinimum", { min: money(rules.ifu.minimum), auto: money(rules.ifu.autoMinimum) })}</li>
          <li>{t("taxes.ruleLines.installments", { a: rules.ifu.installments[0], b: rules.ifu.installments[1], c: rules.ifu.installments[2] })}</li>
          <li>{t("taxes.ruleLines.casnos", { rate: rules.casnos.rate, snmg: money(rules.casnos.snmgMonthly), flat: money(rules.casnos.autoFlat) })}</li>
          <li>{t("taxes.ruleLines.cnas", { employer: rules.cnas.employer, employee: rules.cnas.employee, works: rules.cnas.socialWorks })}</li>
        </ul>
      </Card>
    </div>
  );
}

function PayDialog({ year, obligation, onClose, onDone }: { year: number; obligation: Obligation; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState<number | null>(obligation.amount);
  const [paidOn, setPaidOn] = useState(today());
  const [reference, setReference] = useState("");
  const save = async () => {
    if (await attempt(() => markTaxPaid(ctx(), actor(), { year, obligation: obligation.key, amount: amount ?? 0, paidOn, reference }), t("common.saved"))) onDone();
  };
  return (
    <Modal
      title={`${t("taxes.markPaid")} · ${obligation.form}`}
      onClose={onClose}
      footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" onClick={save}>{t("common.save")}</Button></>}
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("taxes.amountPaid")}><MoneyInput autoFocus value={amount} onChange={setAmount} onEnter={save} /></Field>
          <Field label={t("taxes.paidOn")}><Input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></Field>
        </div>
        <Field label={`${t("taxes.reference")} (${t("common.optional")})`}><Input value={reference} placeholder={t("taxes.referencePlaceholder")} onChange={(e) => setReference(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
