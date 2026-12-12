import { useState } from "react";
import { useTranslation } from "react-i18next";
import { profitByDay, profitByItem, profitSummary, type ProfitRow } from "../core/profit";
import { scopeDates } from "../core/reports";
import { lineNames } from "../core/sales";
import { SERVICES_KEY, staffEarnings } from "../modules/services";
import type { ExportDoc } from "../core/export/doc";
import { Badge, Card, cx, Stat, Table, useLoad, useMoney } from "./components/kit";
import { ctx, usePos } from "./store";

/** Businesses that think in "food cost" (cost of ingredients as a share of the price). */
const FOOD = new Set(["restaurant", "cafe", "bakery", "icecream"]);

export function useProfit(from: string, to: string) {
  const servicesOn = usePos((s) => s.modules.has(SERVICES_KEY));
  const [summary] = useLoad(() => profitSummary(ctx().db, from, to), [from, to]);
  const [days] = useLoad(() => profitByDay(ctx().db, from, to), [from, to]);
  const [items] = useLoad(() => profitByItem(ctx().db, from, to), [from, to]);
  const [earnings] = useLoad(() => (servicesOn ? staffEarnings(ctx().db, scopeDates(from, to)) : Promise.resolve([])), [from, to, servicesOn]);
  const commissions = (earnings ?? []).reduce((s, e) => s + e.commission, 0);
  return { summary, days, items, commissions };
}

/** Margin per day and per product, with what is left after commissions and losses. */
export function ProfitView({ data }: { data: ReturnType<typeof useProfit> }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const food = FOOD.has(usePos((s) => s.shop?.business_type ?? ""));
  const { summary: s, days, items, commissions } = data;
  const [sort, setSort] = useState<"margin" | "pct" | "revenue">("margin");
  if (!s || !days || !items) return null;
  const left = s.margin - commissions - s.losses;
  const pct = (r: { revenue: number; noCostRevenue: number; margin: number }) => {
    const base = r.revenue - r.noCostRevenue;
    return base > 0 ? Math.round((r.margin / base) * 1000) / 10 : null;
  };
  const sorted = [...items].sort((a, b) =>
    sort === "revenue" ? b.revenue - a.revenue : sort === "pct" ? (pct(b) ?? -999) - (pct(a) ?? -999) : b.margin - a.margin);
  const name = (r: ProfitRow) => (lang === "ar" ? lineNames(r.label).ar : lineNames(r.label).fr);
  const foodCost = s.revenue - s.noCostRevenue > 0 ? Math.round((s.cost / (s.revenue - s.noCostRevenue)) * 1000) / 10 : null;
  const maxDay = Math.max(1, ...days.map((d) => Math.abs(d.revenue)));

  return (
    <div className="space-y-5">
      <div data-tour="profit-stats" className="grid gap-3 md:grid-cols-5">
        <Stat label={t("profit.revenue")} value={money(s.revenue)} />
        <Stat label={food ? t("profit.foodCost") : t("profit.cost")} value={money(s.cost)} />
        <Stat tone="money" label={t("profit.margin")} value={money(s.margin)} />
        <Stat label={food ? t("profit.foodCostPct") : t("profit.marginPct")} value={food ? (foodCost === null ? "—" : `${foodCost} %`) : s.marginPct === null ? "—" : `${s.marginPct} %`} />
        <Stat tone={left >= 0 ? "good" : "bad"} label={t("profit.left")} value={money(left)} />
      </div>
      {(commissions > 0 || s.losses > 0) && (
        <p className="text-sm text-muted">
          {t("profit.leftHint")} {commissions > 0 && <>· {t("reports.commission")} <b className="num">−{money(commissions)}</b> </>}
          {s.losses > 0 && <>· {t("profit.losses")} <b className="num">−{money(s.losses)}</b></>}
        </p>
      )}
      {s.itemsWithoutCost > 0 && (
        <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
          {t("profit.missingCost", { n: s.itemsWithoutCost, amount: money(s.noCostRevenue) })}
        </div>
      )}
      {s.estimated && <p className="text-xs text-muted">{t("profit.estimated")}</p>}
      <div className="grid gap-5 lg:grid-cols-[1fr_1.4fr]">
        <Card title={t("profit.byDay")}>
          <div className="space-y-1.5">
            {days.map((d) => (
              <div key={d.key} className="flex items-center gap-2 text-sm">
                <span className="num w-14 shrink-0 text-muted">{d.key.slice(5)}</span>
                <div className="relative h-5 flex-1 overflow-hidden rounded bg-surface" title={`${money(d.revenue)} − ${money(d.cost)}`}>
                  <div className="absolute inset-y-0 start-0 rounded bg-slate-300" style={{ width: `${(Math.max(0, d.revenue) / maxDay) * 100}%` }} />
                  <div className="absolute inset-y-0 start-0 rounded bg-brand-500" style={{ width: `${(Math.max(0, d.margin) / maxDay) * 100}%` }} />
                </div>
                <span className="num w-24 shrink-0 text-end text-muted">{money(d.revenue)}</span>
                <span className={cx("num w-24 shrink-0 text-end font-bold", d.margin < 0 ? "text-rose-700" : "text-brand-700")}>{money(d.margin)}</span>
              </div>
            ))}
            {!days.length && <p className="py-6 text-center text-muted">{t("profit.none")}</p>}
          </div>
          <div className="mt-3 flex gap-4 text-xs text-muted">
            <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-slate-300" />{t("profit.revenue")}</span>
            <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-brand-500" />{t("profit.margin")}</span>
          </div>
        </Card>
        <Card title={t("profit.byItem")} actions={
          <div className="flex gap-1">
            {(["margin", "pct", "revenue"] as const).map((k) => (
              <button key={k} onClick={() => setSort(k)} className={cx("rounded-full px-2.5 py-1 text-xs font-semibold", sort === k ? "bg-ink text-white" : "text-muted hover:bg-surface")}>{t(`profit.sort.${k}`)}</button>
            ))}
          </div>
        }>
          <Table head={["", t("common.qty"), t("profit.revenue"), t("profit.cost"), t("profit.margin"), "%"]} empty={t("profit.none")}>
            {sorted.slice(0, 60).map((r) => {
              const p = pct(r);
              return (
                <tr key={r.key}>
                  <td className="px-3 py-1.5">{name(r)}{r.noCostRevenue > 0 && <> <Badge tone="amber">{t("profit.noCost")}</Badge></>}</td>
                  <td className="num px-3 py-1.5">{r.qty}</td>
                  <td className="num px-3 py-1.5">{money(r.revenue)}</td>
                  <td className="num px-3 py-1.5 text-muted">{r.revenue === r.noCostRevenue ? "—" : money(r.cost)}</td>
                  <td className={cx("num px-3 py-1.5 font-bold", r.margin < 0 ? "text-rose-700" : "text-brand-700")}>{r.revenue === r.noCostRevenue ? "—" : money(r.margin)}</td>
                  <td className={cx("num px-3 py-1.5 text-end", p !== null && p < 10 && "font-semibold text-rose-700")}>{p === null ? "—" : `${p}`}</td>
                </tr>
              );
            })}
          </Table>
        </Card>
      </div>
    </div>
  );
}

/** Tables for the Excel / PDF export. */
export function profitTables(data: ReturnType<typeof useProfit>, t: (k: string) => string, lang: "ar" | "fr"): ExportDoc["tables"] {
  const name = (r: ProfitRow) => (lang === "ar" ? lineNames(r.label).ar : lineNames(r.label).fr);
  return [
    { title: t("profit.byDay"), head: [t("common.date"), t("profit.revenue"), t("profit.cost"), t("profit.margin")], kinds: ["text", "money", "money", "money"],
      rows: (data.days ?? []).map((d) => [d.key, d.revenue, d.cost, d.margin]) },
    { title: t("profit.byItem"), head: [t("common.name"), t("common.qty"), t("profit.revenue"), t("profit.cost"), t("profit.margin")], kinds: ["text", "int", "money", "money", "money"],
      rows: (data.items ?? []).map((r) => [name(r), r.qty, r.revenue, r.cost, r.margin]) },
  ];
}
