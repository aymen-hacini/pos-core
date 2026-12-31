import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ExportButtons, exportSubtitle } from "../export";
import { optionName } from "../../core/options";
import { fmtDay, WarrantyDialog } from "../serials";
import { formatWeight } from "../../core/weight";
import { getSale, lineNames, listSales, refundSale, voidSale, type PaymentMethod, type SaleDetail } from "../../core/sales";
import { attempt, Badge, Button, ConfirmReason, cx, Field, fmtDateTime, Input, Modal, Page, Table, today, useLoad, useMoney, rowProps } from "../components/kit";
import { Icon } from "../components/icons";
import { printSale } from "../print";
import { getCustomer } from "../../core/customers";
import { WhatsAppReceipt } from "../whatsapp";
import { actor, ctx, useCan, usePos } from "../store";

export function Sales() {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(300);
  const [sales, reload] = useLoad(() => listSales(ctx(), { from, to, search: q, limit }), [from, to, q, limit]);
  const [open, setOpen] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  return (
    <Page
      title={t("sales.title")}
      actions={
        <div data-tour="sales-dates" className="flex flex-wrap items-center gap-2">
          <Input type="date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} />
          <Input type="date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} />
          <Input data-search className="w-48" placeholder={t("common.search")} value={q} onChange={(e) => setQ(e.target.value)} />
          <Button hotkey="Alt+G" data-tour="warranty-open" onClick={() => setChecking(true)}><Icon name="barcode" className="size-4" /> {t("serials.check")}</Button>
          <ExportButtons disabled={!sales} base={from === to ? `${t("sales.title")}-${from}` : `${t("sales.title")}-${from}-${to}`} build={async () => {
            const all = await listSales(ctx(), { from, to, search: q, limit: 1_000_000 });
            const status = (s: { kind: string; status: string }) => t(s.kind === "refund" ? "sales.refund" : `sales.${s.status}`);
            const counted = all.filter((s) => s.status !== "voided");
            return {
              title: t("sales.title"), dir: i18n.language === "ar" ? "rtl" : "ltr", subtitle: exportSubtitle(from === to ? from : `${from} → ${to}`),
              tables: [{
                title: t("sales.title"),
                head: [t("sales.number"), t("common.date"), t("sales.cashier"), t("sales.customer"), t("sales.status"), t("checkout.discount"), t("sales.total")],
                kinds: ["text", "text", "text", "text", "text", "money", "money"],
                rows: all.map((s) => [s.number, fmtDateTime(s.created_at), s.cashier_name, s.customer_name ?? "", status(s), s.discount || null, s.total]),
                total: ["", "", "", "", "", null, counted.reduce((n, s) => n + s.total, 0)],
              }],
            };
          }} />
        </div>
      }
    >
      <Table head={[t("sales.number"), t("common.date"), t("sales.cashier"), t("sales.customer"), t("sales.status"), t("sales.total")]} empty={t("sales.noSales")} tour="sales-table">
        {sales?.map((s, i) => (
          <tr key={s.id} data-tour={i === 0 ? "sale-row-0" : undefined} {...rowProps(() => setOpen(s.id))}>
            <td className="num px-3 py-2 font-semibold">{s.number}</td>
            <td className="num px-3 py-2">{fmtDateTime(s.created_at)}</td>
            <td className="px-3 py-2">{s.cashier_name}</td>
            <td className="px-3 py-2">{s.customer_name ?? "—"}</td>
            <td className="px-3 py-2"><StatusBadge kind={s.kind} status={s.status} /></td>
            <td className={cx("num px-3 py-2 text-end font-bold", s.status === "voided" && "text-muted line-through", s.total < 0 && "text-rose-700")}>{money(s.total)}</td>
          </tr>
        ))}
      </Table>
      {sales?.length === limit && <Button className="mt-3" onClick={() => setLimit(limit + 300)}>{t("common.showMore")}</Button>}
      {checking && <WarrantyDialog onClose={() => setChecking(false)} onOpenSale={(id) => { setChecking(false); setOpen(id); }} />}
      {open && <SaleModal id={open} onClose={() => setOpen(null)} onChanged={reload} onOpen={setOpen} />}
    </Page>
  );
}

function StatusBadge({ kind, status }: { kind: string; status: string }) {
  const { t } = useTranslation();
  if (kind === "refund") return <Badge tone="amber">{t("sales.refund")}</Badge>;
  if (status === "voided") return <Badge tone="red">{t("sales.voided")}</Badge>;
  if (status === "refunded") return <Badge tone="amber">{t("sales.refunded")}</Badge>;
  return <Badge tone="green">{t("sales.completed")}</Badge>;
}

function SaleModal({ id, onClose, onChanged, onOpen }: { id: string; onClose: () => void; onChanged: () => void; onOpen: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const shift = usePos((s) => s.shift);
  const canVoid = useCan("sale.void");
  const canRefund = useCan("sale.refund");
  const [sale, reload] = useLoad(() => getSale(ctx(), id), [id]);
  const [voiding, setVoiding] = useState(false);
  const [refunding, setRefunding] = useState(false);
  const [sharing, setSharing] = useState<string | null>(null);
  if (!sale) return null;
  const share = async () => setSharing(sale.customer_id ? ((await getCustomer(ctx(), sale.customer_id))?.phone ?? "") : "");
  const isSale = sale.kind === "sale" && sale.status === "completed";
  const voidable = isSale && canVoid && shift?.id === sale.shift_id && sale.refunds.length === 0;

  return (
    <Modal
      wide
      title={`${t("sales.detail")} · ${sale.number}`}
      onClose={onClose}
      footer={
        <>
          {sale.refund_of_id && <Button variant="ghost" onClick={() => onOpen(sale.refund_of_id!)}><Icon name="undo" className="size-4" /> {t("sales.detail")}</Button>}
          <Button hotkey="Ctrl+P" onClick={() => printSale(sale.id, { reprint: true })}><Icon name="print" className="size-4" /> {t("common.reprint")}</Button>
          {sale.kind === "sale" && <Button hotkey="Alt+W" onClick={() => void share()}><Icon name="whatsapp" className="size-4" /> {t("whatsapp.send")}</Button>}
          {isSale && canRefund && shift && <Button hotkey="Alt+R" variant="secondary" onClick={() => setRefunding(true)}><Icon name="undo" className="size-4" /> {t("sales.refundSale")}</Button>}
          {voidable && <Button hotkey="Alt+V" variant="danger" onClick={() => setVoiding(true)}>{t("sales.void")}</Button>}
        </>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
        <StatusBadge kind={sale.kind} status={sale.status} />
        <span className="num">{fmtDateTime(sale.created_at)}</span>
        <span>{t("sales.cashier")}: <b>{sale.cashier_name}</b></span>
        {sale.customer_name && <span>{t("sales.customer")}: <b>{sale.customer_name}</b></span>}
        {sale.void_reason && <span className="text-rose-700">{t("common.reason")}: {sale.void_reason}</span>}
        {sale.kind === "refund" && sale.note && <span className="text-amber-700">{t("common.reason")}: {sale.note}</span>}
      </div>
      <Table head={[t("sales.lines"), t("common.qty"), t("common.price"), t("checkout.discount"), t("checkout.lineStaff"), t("common.total")]}>
        {sale.lines.map((l) => {
          const n = lineNames(l.name_snapshot);
          return (
            <tr key={l.id}>
              <td className="px-3 py-2">
                {i18n.language === "ar" ? n.ar : n.fr}
                {l.grams != null && <div className="num text-xs text-muted">{formatWeight(Math.abs(l.grams), i18n.language as "ar" | "fr")}</div>}
                {l.options.length > 0 && <div className="text-xs text-brand-700">{l.options.map((o) => optionName(o.name, i18n.language as "ar" | "fr") + (o.price ? ` +${money(o.price)}` : "")).join(" · ")}</div>}
                {l.serials.map((sn) => (
                  <div key={sn.serial} className="num text-xs text-brand-700" dir="ltr">
                    {t("serials.sn")} {sn.serial}{sn.warranty_until && ` · ${t("serials.warrantyUntil", { date: fmtDay(sn.warranty_until, i18n.language as "ar" | "fr") })}`}
                  </div>
                ))}
              </td>
              <td className="num px-3 py-2">{l.qty}</td>
              <td className="num px-3 py-2">{money(l.unit_price)}</td>
              <td className="num px-3 py-2">{l.discount ? money(l.discount) : "—"}</td>
              <td className="px-3 py-2">{l.staff_name ?? "—"}</td>
              <td className="num px-3 py-2 text-end font-semibold">{money(l.line_total)}</td>
            </tr>
          );
        })}
      </Table>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div className="space-y-1 rounded-xl bg-surface p-3 text-sm">
          <Row label={t("checkout.subtotal")} value={money(sale.subtotal)} />
          {sale.discount !== 0 && <Row label={t("checkout.discount")} value={money(-sale.discount)} />}
          {sale.rounding !== 0 && <Row label={t("checkout.rounding")} value={money(sale.rounding)} />}
          <Row label={t("common.total")} value={money(sale.total)} bold />
        </div>
        <div className="space-y-1 rounded-xl bg-surface p-3 text-sm">
          <div className="font-semibold">{t("sales.payments")}</div>
          {sale.payments.map((p) => (
            <Row key={p.id} label={`${t(`checkout.${p.method}`)}${p.reference ? ` (${p.reference})` : ""}${p.change ? ` · ${t("checkout.change")} ${money(p.change)}` : ""}`} value={money(p.amount)} />
          ))}
        </div>
      </div>
      {sale.refunds.length > 0 && (
        <div className="mt-4">
          <div className="mb-1 font-semibold">{t("sales.refunds")}</div>
          {sale.refunds.map((r) => (
            <button key={r.id} onClick={() => onOpen(r.id)} className="flex w-full justify-between rounded-lg px-2 py-1 text-sm hover:bg-surface">
              <span className="num">{r.number} · {fmtDateTime(r.created_at)} · {r.note}</span>
              <span className="num font-semibold text-rose-700">{money(r.total)}</span>
            </button>
          ))}
        </div>
      )}
      {!voidable && isSale && canVoid && <p className="mt-3 text-xs text-muted">{t("sales.voidHint")}</p>}

      {voiding && (
        <ConfirmReason
          danger
          title={t("sales.voidReason")}
          onClose={() => setVoiding(false)}
          onConfirm={async (reason) => {
            const ok = await attempt(() => voidSale(ctx(), actor(), sale.id, reason));
            if (ok) { reload(); onChanged(); }
            return ok;
          }}
        />
      )}
      {sharing !== null && <WhatsAppReceipt saleId={sale.id} phone={sharing} onClose={() => setSharing(null)} />}
      {refunding && <RefundDialog sale={sale} onClose={() => setRefunding(false)} onDone={(newId) => { setRefunding(false); onChanged(); onOpen(newId); }} />}
    </Modal>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={cx("flex justify-between gap-2", bold && "text-base font-bold")}>
      <span>{label}</span>
      <span className="num">{value}</span>
    </div>
  );
}

function RefundDialog({ sale, onClose, onDone }: { sale: SaleDetail; onClose: () => void; onDone: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const [qty, setQty] = useState<Record<string, number>>({});
  // A sale paid on kridi is refunded by lowering the debt, not with cash from the drawer.
  const [method, setMethod] = useState<PaymentMethod>(sale.payments.some((p) => p.method === "credit") ? "credit" : "cash");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const any = Object.values(qty).some((q) => q > 0);
  return (
    <Modal
      title={t("sales.refundTitle")}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            variant="primary"
            disabled={!any || !reason.trim() || busy}
            onClick={async () => {
              setBusy(true);
              let res: { id: string } | undefined;
              const ok = await attempt(async () => {
                res = await refundSale(ctx(), actor(), {
                  saleId: sale.id,
                  lines: Object.entries(qty).filter(([, q]) => q > 0).map(([saleLineId, q]) => ({ saleLineId, qty: q })),
                  method,
                  reason,
                });
              });
              setBusy(false);
              if (ok && res) {
                void printSale(res.id, { openDrawer: method === "cash" });
                onDone(res.id);
              }
            }}
          >
            {t("sales.refundSale")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex justify-end">
          <Button hotkey="Alt+A" size="sm" onClick={() => setQty(Object.fromEntries(sale.lines.map((l) => [l.id, l.qty - l.refunded_qty])))}>{t("sales.refundAll")}</Button>
        </div>
        {sale.lines.filter((l) => l.qty - l.refunded_qty > 0).map((l) => {
          const n = lineNames(l.name_snapshot);
          const left = l.qty - l.refunded_qty;
          return (
            <div key={l.id} className="flex items-center justify-between gap-3">
              <span className="flex-1">{i18n.language === "ar" ? n.ar : n.fr} <span className="num text-muted">×{left}</span>
                {l.options.length > 0 && <span className="block text-xs text-brand-700">{l.options.map((o) => optionName(o.name, i18n.language as "ar" | "fr")).join(" · ")}</span>}</span>
              <Input type="number" min={0} max={left} className="num w-24" value={qty[l.id] ?? 0} onChange={(e) => setQty({ ...qty, [l.id]: Math.max(0, Math.min(left, Number(e.target.value) || 0)) })} />
            </div>
          );
        })}
        <Field label={t("sales.refundMethod")}>
          <div className="flex gap-2">
            {(["cash", "transfer", ...(sale.customer_id ? ["credit"] : [])] as PaymentMethod[]).map((m) => (
              <button key={m} onClick={() => setMethod(m)} className={cx("rounded-xl px-3 py-2 font-semibold transition-all", method === m ? "bg-brand-50 text-brand-800 ring-2 ring-brand-600" : "bg-white ring-1 ring-line")}>{t(`checkout.${m}`)}</button>
            ))}
          </div>
        </Field>
        <Field label={t("common.reason")}><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
