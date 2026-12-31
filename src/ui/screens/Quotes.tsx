import { useState } from "react";
import { useTranslation } from "react-i18next";
import { formatWeight } from "../../core/weight";
import { cancelQuote, getQuote, listQuotes, type QuoteStatus } from "../../modules/quotes";
import { attempt, Badge, Button, ConfirmReason, cx, fmtDateTime, Input, Modal, Page, Table, useLoad, useMoney, rowProps } from "../components/kit";
import { Icon } from "../components/icons";
import { printQuote } from "../print";
import { loadQuoteToCheckout } from "../quotes";
import { fmtDay } from "../serials";
import { usePos, actor, ctx } from "../store";

const TONE: Record<QuoteStatus, "blue" | "amber" | "green" | "slate"> = { open: "blue", expired: "amber", converted: "green", cancelled: "slate" };

/** Quotes and pro forma invoices: made from the checkout, kept here until sold or cancelled. */
export function Quotes() {
  const { t } = useTranslation();
  const money = useMoney();
  const [q, setQ] = useState("");
  const [openOnly, setOpenOnly] = useState(true);
  const [rows, reload] = useLoad(() => listQuotes(ctx(), { open: openOnly, search: q }), [openOnly, q]);
  const [shown, setShown] = useState<string | null>(null);
  return (
    <Page
      title={t("quotes.title")}
      actions={<>
        <Input className="w-64" placeholder={t("quotes.search")} value={q} onChange={(e) => setQ(e.target.value)} />
        <Button hotkey="Alt+N|Insert" data-tour="quote-new" variant="primary" onClick={() => usePos.getState().go("checkout")}><Icon name="plus" className="size-4" /> {t("quotes.new")}</Button>
      </>}
    >
      <p className="mb-3 text-sm text-muted">{t("quotes.howTo")}</p>
      <div className="mb-3 flex gap-1">
        {[true, false].map((o) => (
          <button key={String(o)} onClick={() => setOpenOnly(o)} className={cx("rounded-full px-4 py-1.5 text-sm font-semibold", openOnly === o ? "bg-ink text-white" : "bg-white ring-1 ring-line hover:bg-slate-50")}>
            {o ? t("quotes.openOnly") : t("quotes.all")}
          </button>
        ))}
      </div>
      <div data-tour="quote-list">
        <Table head={[t("quotes.number"), t("quotes.client"), t("common.date"), t("quotes.validUntil"), t("common.total"), t("common.status")]} empty={t("quotes.empty")}>
          {(rows ?? []).map((r) => (
            <tr key={r.id} {...rowProps(() => setShown(r.id))}>
              <td className="px-3 py-2"><span className="num font-bold">#{r.number}</span> <span className="text-xs text-muted">{t(`quotes.kind.${r.kind}`)}</span></td>
              <td className="px-3 py-2 font-semibold">{r.client_name || r.customer_name || "—"}</td>
              <td className="px-3 py-2 text-muted">{fmtDateTime(r.created_at)}</td>
              <td className="num px-3 py-2">{r.valid_until ? fmtDay(r.valid_until, "fr") : "—"}</td>
              <td className="num px-3 py-2 font-bold">{money(r.total)}</td>
              <td className="px-3 py-2"><Badge tone={TONE[r.status]}>{t(`quotes.status.${r.status}`)}</Badge></td>
            </tr>
          ))}
        </Table>
      </div>
      {shown && <QuoteModal id={shown} onClose={() => setShown(null)} onChanged={reload} />}
    </Page>
  );
}

function QuoteModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const [d, reload] = useLoad(() => getQuote(ctx(), id), [id]);
  const [cancelling, setCancelling] = useState(false);
  if (!d) return null;
  const open = d.status === "open" || d.status === "expired";
  if (cancelling) {
    return (
      <ConfirmReason danger title={`${t("quotes.cancel")} · #${d.number}`} onClose={() => setCancelling(false)}
        onConfirm={async (reason) => { const ok = await attempt(() => cancelQuote(ctx(), actor(), d.id, reason), t("common.saved")); if (ok) { reload(); onChanged(); setCancelling(false); } return false; }} />
    );
  }
  return (
    <Modal wide title={`${t(`quotes.kind.${d.kind}`)} #${d.number}`} onClose={onClose}
      footer={<>
        {open && <Button variant="ghost" className="me-auto text-rose-600" onClick={() => setCancelling(true)}>{t("quotes.cancel")}</Button>}
        <Button hotkey="Ctrl+P" onClick={() => void printQuote(d.id)}><Icon name="print" className="size-4" /> {t("quotes.printA4")}</Button>
        {open && <Button hotkey="F12" data-tour="quote-load" variant="primary" onClick={async () => { if (await loadQuoteToCheckout(d.id)) onClose(); }}>{t("quotes.load")} · {money(d.total)}</Button>}
      </>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-xl bg-surface p-3 text-sm">
          <span className="text-muted">{t("quotes.client")}</span><span className="font-semibold">{d.client_name || d.customer_name || "—"}</span>
          {d.client_details && <><span className="text-muted">{t("quotes.clientDetails")}</span><span className="whitespace-pre-line">{d.client_details}</span></>}
          <span className="text-muted">{t("common.date")}</span><span>{fmtDateTime(d.created_at)} · {d.staff_name}</span>
          <span className="text-muted">{t("quotes.validUntil")}</span><span className="num">{d.valid_until ? fmtDay(d.valid_until, lang) : "—"}</span>
          <span className="text-muted">{t("common.status")}</span><span><Badge tone={TONE[d.status]}>{t(`quotes.status.${d.status}`)}</Badge>{d.sale_number && <span className="num ms-2 text-muted">{t("repairs.sale")} {d.sale_number}</span>}{d.cancel_reason && <span className="ms-2 text-muted">{d.cancel_reason}</span>}</span>
          {d.note && <><span className="text-muted">{t("common.note")}</span><span>{d.note}</span></>}
        </div>
        <Table head={[t("common.name"), t("common.qty"), t("common.price"), t("common.total")]}>
          {d.lines.map((l) => (
            <tr key={l.id}>
              <td className="px-3 py-2 font-semibold">{lang === "ar" ? l.name_ar || l.name_fr : l.name_fr || l.name_ar}</td>
              <td className="num px-3 py-2">{l.grams ? formatWeight(l.grams, lang) : l.qty}</td>
              <td className="num px-3 py-2">{money(l.unit_price)}{l.discount > 0 && <span className="ms-1 text-xs text-muted">−{money(l.discount)}</span>}</td>
              <td className="num px-3 py-2 font-bold">{money(l.line_total)}</td>
            </tr>
          ))}
        </Table>
        <div className="flex flex-col items-end gap-0.5 text-sm">
          {d.discount > 0 && <span className="text-muted">{t("checkout.discount")} <span className="num">−{money(d.discount)}</span></span>}
          <span className="num text-2xl font-bold">{money(d.total)}</span>
        </div>
      </div>
    </Modal>
  );
}
