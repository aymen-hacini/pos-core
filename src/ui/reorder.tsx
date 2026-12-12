import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatWeight } from "../core/weight";
import {
  closeSupplierOrder, createSupplierOrder, listSupplierOrders, orderMessage, productionPlan, reorderSuggestions, type OrderLine, type ReorderRow,
} from "../modules/inventory/reorder";
import { listSuppliers } from "../modules/suppliers";
import { PREORDERS_KEY } from "../modules/preorders";
import { attempt, Badge, Button, cx, fmtDateTime, Modal, MoneyInput, Select, Table, today, useLoad } from "./components/kit";
import { Icon } from "./components/icons";
import { openWhatsApp } from "./external";
import { play } from "./sound";
import { actor, ctx, usePos } from "./store";
import { addDays } from "../modules/suppliers";

type Tab = "suggest" | "orders" | "production";

/** What to order and from whom, sent by WhatsApp; bakeries also get what to bake tomorrow. */
export function ReorderDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const bakery = usePos((s) => s.modules.has(PREORDERS_KEY));
  const [tab, setTab] = useState<Tab>("suggest");
  return (
    <Modal wide title={t("reorder.title")} onClose={onClose}>
      <div className="mb-4 flex gap-1">
        {(["suggest", "orders", ...(bakery ? ["production"] as const : [])] as Tab[]).map((k) => (
          <button key={k} onClick={() => setTab(k)} className={cx("rounded-full px-3.5 py-1.5 text-sm font-semibold", tab === k ? "bg-ink text-white" : "text-muted hover:bg-surface")}>{t(`reorder.tabs.${k}`)}</button>
        ))}
      </div>
      {tab === "suggest" && <Suggestions onSent={() => setTab("orders")} />}
      {tab === "orders" && <Orders />}
      {tab === "production" && <Production />}
    </Modal>
  );
}

function Suggestions({ onSent }: { onSent: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const [cover, setCover] = useState(7);
  const [rows] = useLoad(() => reorderSuggestions(ctx(), { cover }), [cover]);
  const [suppliers] = useLoad(() => listSuppliers(ctx()), []);
  const [qty, setQty] = useState<Record<string, number | null>>({});
  const [pick, setPick] = useState<Record<string, string>>({});
  const shop = usePos((s) => s.shop!);
  const groups = useMemo(() => {
    const m = new Map<string, ReorderRow[]>();
    for (const r of rows ?? []) m.set(r.supplier_id ?? "", [...(m.get(r.supplier_id ?? "") ?? []), r]);
    return [...m.entries()].sort(([a], [b]) => (a ? 0 : 1) - (b ? 0 : 1));
  }, [rows]);
  const q = (r: ReorderRow) => qty[r.item_id] === undefined ? r.suggested : (qty[r.item_id] ?? 0);
  const show = (r: ReorderRow, n: number) => (r.weighed ? formatWeight(n, lang) : String(n));

  const send = async (supplierKey: string, list: ReorderRow[]) => {
    const supplierId = supplierKey || pick[supplierKey] || null;
    const sup = suppliers?.find((s) => s.id === supplierId);
    const lines: OrderLine[] = list.filter((r) => q(r) > 0).map((r) => ({ itemId: r.item_id, name_fr: r.name_fr, name_ar: r.name_ar, qty: q(r), weighed: !!r.weighed, unitCost: r.cost }));
    if (!lines.length) return;
    let saved: { number: number } | null = null;
    if (!(await attempt(async () => { saved = await createSupplierOrder(ctx(), actor(), { supplierId, lines }); }))) return;
    play("success");
    const text = orderMessage({ lines }, lang, {
      hello: t("reorder.wa.hello"), supplier: sup?.name ?? "", intro: t("reorder.wa.intro", { n: saved!.number, shop: shop.name }), thanks: t("reorder.wa.thanks"), kg: t("weight.kg"), shop: shop.name,
    });
    await openWhatsApp(sup?.phone, text);
    onSent();
  };

  if (!rows) return null;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-muted">{t("reorder.cover")}</span>
        {[3, 7, 14, 30].map((d) => (
          <button key={d} onClick={() => setCover(d)} className={cx("rounded-full px-3 py-1 font-semibold", cover === d ? "bg-brand-600 text-white" : "bg-surface")}>{t("reorder.days", { n: d })}</button>
        ))}
        <span className="ms-auto text-xs text-muted">{t("reorder.how")}</span>
      </div>
      {!rows.length && <p className="rounded-xl bg-emerald-50 p-4 text-center font-semibold text-emerald-800">{t("reorder.nothing")}</p>}
      {groups.map(([key, list]) => {
        const sup = suppliers?.find((s) => s.id === key);
        const total = list.reduce((n, r) => n + (r.cost ?? 0) * (r.weighed ? q(r) / 1000 : q(r)), 0);
        return (
          <div key={key || "none"} data-tour={key ? "reorder-group" : undefined} className="rounded-2xl ring-1 ring-line">
            <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
              <Icon name="truck" className="size-5 text-muted" />
              {key ? <span className="font-bold">{sup?.name ?? list[0]!.supplier_name}</span> : (
                <span className="flex items-center gap-2"><span className="font-bold">{t("reorder.noSupplier")}</span>
                  <Select className="h-9 w-48" value={pick[""] ?? ""} onChange={(e) => setPick({ ...pick, "": e.target.value })}>
                    <option value="">{t("reorder.chooseSupplier")}</option>
                    {(suppliers ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </Select>
                </span>
              )}
              {total > 0 && <span className="num text-sm text-muted">≈ {Math.round(total).toLocaleString("fr-DZ")} {t("receipt.currency")}</span>}
              <Button size="sm" variant="primary" className="ms-auto" onClick={() => void send(key, list)}><Icon name="whatsapp" className="size-4" /> {t("reorder.send")}</Button>
            </div>
            <Table head={[t("common.name"), t("reorder.onHand"), t("reorder.perDay"), t("reorder.daysLeft"), t("reorder.order")]}>
              {list.map((r) => (
                <tr key={r.item_id}>
                  <td className="px-3 py-1.5 font-semibold">{lang === "ar" ? r.name_ar || r.name_fr : r.name_fr || r.name_ar}</td>
                  <td className={cx("num px-3 py-1.5", r.qty <= 0 && "font-bold text-rose-700")}>{show(r, r.qty)}</td>
                  <td className="num px-3 py-1.5 text-muted">{r.weighed ? formatWeight(Math.round(r.per_day), lang) : r.per_day}</td>
                  <td className="px-3 py-1.5">{r.days_left === null ? <span className="text-muted">—</span> : <Badge tone={r.days_left <= 2 ? "red" : r.days_left <= 5 ? "amber" : "slate"}>{t("reorder.days", { n: r.days_left })}</Badge>}</td>
                  <td className="w-32 px-3 py-1">{r.weighed
                    ? <span className="num font-bold">{formatWeight(q(r), lang)}</span>
                    : <MoneyInput value={q(r)} onChange={(n) => setQty({ ...qty, [r.item_id]: n })} />}</td>
                </tr>
              ))}
            </Table>
          </div>
        );
      })}
    </div>
  );
}

function Orders() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const [orders, reload] = useLoad(() => listSupplierOrders(ctx()), []);
  return (
    <Table head={[t("reorder.number"), t("common.date"), t("suppliers.title"), t("reorder.lines"), t("common.status"), ""]} empty={t("reorder.noOrders")}>
      {(orders ?? []).map((o) => (
        <tr key={o.id}>
          <td className="num px-3 py-2 font-bold">{o.number}</td>
          <td className="px-3 py-2 text-muted">{fmtDateTime(o.created_at)}</td>
          <td className="px-3 py-2 font-semibold">{o.supplier_name ?? "—"}</td>
          <td className="px-3 py-2 text-sm">{o.lines.map((l) => `${l.weighed ? formatWeight(l.qty, lang) : l.qty} × ${lang === "ar" ? l.name_ar || l.name_fr : l.name_fr}`).join(", ")}</td>
          <td className="px-3 py-2"><Badge tone={o.status === "open" ? "amber" : o.status === "received" ? "green" : "slate"}>{t(`reorder.status.${o.status}`)}</Badge></td>
          <td className="px-3 py-2 text-end">{o.status === "open" && <Button size="sm" variant="ghost" onClick={async () => { if (await attempt(() => closeSupplierOrder(ctx(), actor(), o.id, "cancelled"))) reload(); }}>{t("common.cancel")}</Button>}</td>
        </tr>
      ))}
    </Table>
  );
}

function Production() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const [day, setDay] = useState(addDays(today(), 1));
  const [rows] = useLoad(() => productionPlan(ctx(), day), [day]);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-sm">
        <span className="text-muted">{t("reorder.planFor")}</span>
        <input type="date" className="h-9 rounded-lg px-2 ring-1 ring-line" value={day} onChange={(e) => setDay(e.target.value)} />
        <span className="ms-auto text-xs text-muted">{t("reorder.planHow")}</span>
      </div>
      <Table head={[t("common.name"), t("reorder.usual"), t("reorder.preordered"), t("reorder.toBake")]} empty={t("reorder.noPlan")}>
        {(rows ?? []).map((r) => (
          <tr key={r.item_id}>
            <td className="px-3 py-1.5 font-semibold">{lang === "ar" ? r.name_ar : r.name_fr}</td>
            <td className="num px-3 py-1.5 text-muted">{r.usual}</td>
            <td className="num px-3 py-1.5">{r.ordered || "—"}</td>
            <td className="num px-3 py-1.5 text-lg font-bold text-brand-700">{r.plan}</td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
