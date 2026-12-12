import { useState } from "react";
import { useTranslation } from "react-i18next";
import { periodReport, scopeDates, type GroupTotal } from "../../core/reports";
import { lineNames } from "../../core/sales";
import { staffEarnings, SERVICES_KEY } from "../../modules/services";
import { Button, Card, daysAgo, Input, Page, Stat, Table, today, useLoad, useMoney } from "../components/kit";
import { ctx, usePos } from "../store";
import { ExportButtons, exportSubtitle } from "../export";
import type { ExportDoc } from "../../core/export/doc";
import { ProfitView, profitTables, useProfit } from "../profit";
import { cx } from "../components/kit";

export function Reports() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const servicesOn = usePos((s) => s.modules.has(SERVICES_KEY));
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [r] = useLoad(() => periodReport(ctx(), from, to), [from, to]);
  const [view, setView] = useState<"sales" | "profit">("sales");
  const profit = useProfit(from, to);
  const [earnings] = useLoad(() => (servicesOn ? staffEarnings(ctx().db, scopeDates(from, to)) : Promise.resolve([])), [from, to, servicesOn]);
  const label = (l: string | null) => (l ? (lang === "ar" ? lineNames(l).ar : lineNames(l).fr) : "—");

  const group = (title: string, rows: GroupTotal[], qtyLabel = t("common.qty")) => ({
    title, head: [t("common.name"), qtyLabel, t("common.total")], kinds: ["text", "int", "money"] as const,
    rows: rows.map((g) => [label(g.label), g.qty, g.amount]),
    total: ["", rows.reduce((n, g) => n + g.qty, 0), rows.reduce((n, g) => n + g.amount, 0)],
  });
  const reportDoc = (): ExportDoc => {
    if (!r) throw new Error("no report");
    const tables: ExportDoc["tables"] = [
      { title: t("reports.byDay"), head: [t("common.date"), t("reports.sales"), t("common.total")], kinds: ["text", "int", "money"],
        rows: r.byDay.map((d) => [d.day, d.count, d.amount]), total: ["", r.byDay.reduce((n, d) => n + d.count, 0), r.byDay.reduce((n, d) => n + d.amount, 0)] },
      { title: t("reports.byPayment"), head: [t("common.name"), t("reports.sales"), t("common.total")], kinds: ["text", "int", "money"],
        rows: r.payments.map((p) => [t(`checkout.${p.method}`), p.count, p.amount]) },
      { ...group(t("reports.byItem"), r.byItem), kinds: ["text", "int", "money"] },
      { ...group(t("reports.byCategory"), r.byCategory), kinds: ["text", "int", "money"] },
      { ...group(t("reports.byStaff"), r.byStaff.map((s) => ({ ...s, label: s.label ?? "—" }))), kinds: ["text", "int", "money"] },
      { ...group(t("reports.byCashier"), r.byCashier, t("reports.sales")), kinds: ["text", "int", "money"] },
    ];
    if (view === "profit") tables.unshift(...profitTables(profit, t, lang));
    if (earnings?.length) tables.push({
      title: t("reports.earnings"), head: [t("common.name"), t("reports.services"), t("reports.revenue"), t("reports.commission")], kinds: ["text", "int", "money", "money"],
      rows: earnings.map((e) => [e.staff_name, e.services, e.revenue, e.commission]),
    });
    return {
      title: t("reports.title"), dir: lang === "ar" ? "rtl" : "ltr",
      subtitle: exportSubtitle(from === to ? from : `${from} → ${to}`),
      summary: [
        { label: t("reports.net"), value: r.summary.net, kind: "money" },
        { label: `${t("reports.sales")} (${r.summary.saleCount})`, value: r.summary.netSales, kind: "money" },
        { label: t("reports.avgTicket"), value: r.summary.averageTicket, kind: "money" },
        { label: `${t("reports.refunds")} (${r.summary.refundCount})`, value: r.summary.refundTotal, kind: "money" },
        { label: t("reports.discounts"), value: r.summary.lineDiscounts + r.summary.cartDiscounts, kind: "money" },
        { label: t("reports.creditOutstanding"), value: r.creditOutstanding, kind: "money" },
      ],
      tables,
    };
  };

  const groupTable = (title: string, rows: GroupTotal[], qtyLabel = t("common.qty")) => (
    <Card title={title}>
      <Table head={["", qtyLabel, t("common.total")]}>
        {rows.map((g) => (
          <tr key={g.key ?? "none"}>
            <td className="px-3 py-1.5">{label(g.label)}</td>
            <td className="num px-3 py-1.5">{g.qty}</td>
            <td className="num px-3 py-1.5 text-end font-semibold">{money(g.amount)}</td>
          </tr>
        ))}
      </Table>
    </Card>
  );

  return (
    <Page
      title={t("reports.title")}
      actions={
        <>
          <div data-tour="report-view" className="flex rounded-full bg-white p-0.5 ring-1 ring-line">
            {(["sales", "profit"] as const).map((v) => (
              <button key={v} onClick={() => setView(v)} className={cx("rounded-full px-3.5 py-1.5 text-sm font-semibold", view === v ? "bg-ink text-white" : "text-muted")}>{t(`reports.view.${v}`)}</button>
            ))}
          </div>
          <div data-tour="report-range" className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => { setFrom(today()); setTo(today()); }}>{t("common.today")}</Button>
          <Button size="sm" onClick={() => { setFrom(daysAgo(6)); setTo(today()); }}>{t("reports.thisWeek")}</Button>
          <Button size="sm" onClick={() => { setFrom(today().slice(0, 8) + "01"); setTo(today()); }}>{t("reports.thisMonth")}</Button>
          <Input type="date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} />
          <Input type="date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <span data-tour="report-export"><ExportButtons disabled={!r} base={from === to ? `${t("reports.title")}-${from}` : `${t("reports.title")}-${from}-${to}`} build={() => reportDoc()} /></span>
        </>
      }
    >
      {view === "profit" && <ProfitView data={profit} />}
      {view === "sales" && r && (
        <div className="space-y-5">
          <div data-tour="report-stats" className="grid gap-3 md:grid-cols-5">
            <Stat tone="money" label={t("reports.net")} value={money(r.summary.net)} />
            <Stat label={`${t("reports.sales")} (${r.summary.saleCount})`} value={money(r.summary.netSales)} />
            <Stat label={t("reports.avgTicket")} value={money(r.summary.averageTicket)} />
            <Stat label={`${t("reports.refunds")} (${r.summary.refundCount})`} value={money(r.summary.refundTotal)} />
            <Stat label={t("reports.creditOutstanding")} value={money(r.creditOutstanding)} />
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title={t("reports.byPayment")}>
              {r.payments.map((p) => (
                <div key={p.method} className="flex justify-between py-1"><span>{t(`checkout.${p.method}`)} ({p.count})</span><span className="num font-semibold">{money(p.amount)}</span></div>
              ))}
              <div className="flex justify-between border-t py-1 text-sm text-muted"><span>{t("receipt.repayments")}</span><span className="num">{money(r.credit.repaymentsCash + r.credit.repaymentsTransfer)}</span></div>
              <div className="flex justify-between py-1 text-sm text-muted"><span>{t("reports.discounts")}</span><span className="num">{money(r.summary.lineDiscounts + r.summary.cartDiscounts)}</span></div>
            </Card>
            <Card title={t("reports.byDay")}>
              <ByDayBars rows={r.byDay} money={money} />
            </Card>
            {servicesOn && earnings && earnings.length > 0 && (
              <Card title={t("reports.earnings")} className="lg:col-span-2">
                <Table head={["", t("reports.services"), t("reports.revenue"), t("reports.commission")]}>
                  {earnings.map((e) => (
                    <tr key={e.staff_id}>
                      <td className="px-3 py-1.5 font-semibold">{e.staff_name}</td>
                      <td className="num px-3 py-1.5">{e.services}</td>
                      <td className="num px-3 py-1.5">{money(e.revenue)}</td>
                      <td className="num px-3 py-1.5 text-end font-bold text-brand-700">{money(e.commission)}</td>
                    </tr>
                  ))}
                </Table>
              </Card>
            )}
            {groupTable(t("reports.byItem"), r.byItem)}
            {groupTable(t("reports.byCategory"), r.byCategory)}
            {groupTable(t("reports.byStaff"), r.byStaff.map((s) => ({ ...s, label: s.label ?? "—" })))}
            {groupTable(t("reports.byCashier"), r.byCashier, t("reports.sales"))}
          </div>
        </div>
      )}
    </Page>
  );
}

/** Plain horizontal bars: one per day, labelled with the amount (no chart library needed offline). */
function ByDayBars({ rows, money }: { rows: { day: string; count: number; amount: number }[]; money: (n: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.amount));
  return (
    <div className="space-y-1.5">
      {rows.map((r) => (
        <div key={r.day} className="flex items-center gap-2 text-sm">
          <span className="num w-20 shrink-0 text-muted">{r.day.slice(5)}</span>
          <div className="h-5 flex-1 rounded bg-surface">
            <div className="h-5 rounded bg-brand-500" style={{ width: `${(Math.max(0, r.amount) / max) * 100}%` }} />
          </div>
          <span className="num w-28 shrink-0 text-end font-semibold">{money(r.amount)}</span>
        </div>
      ))}
    </div>
  );
}
