import { useState } from "react";
import { useTranslation } from "react-i18next";
import { itemName } from "../core/catalog";
import { formatWeight } from "../core/weight";
import { daysUntil, listLots, writeOffLot, type LotRow } from "../modules/expiry";
import { attempt, Badge, Button, cx, Field, Input, Modal, Table, today, useLoad, useMoney } from "./components/kit";
import { Icon } from "./components/icons";
import { fmtDay } from "./serials";
import { actor, ctx, useCan } from "./store";

/** Days before expiry when a lot starts showing as "soon". */
export const SOON_DAYS = 7;

export type ExpiryTone = "red" | "amber" | "green";

export function expiryTone(date: string, now = today()): ExpiryTone {
  const d = daysUntil(date, now);
  return d < 0 ? "red" : d <= SOON_DAYS ? "amber" : "green";
}

/** "dans 5 j", "aujourd'hui", "périmé depuis 2 j". */
export function useDaysText() {
  const { t } = useTranslation();
  return (date: string) => {
    const d = daysUntil(date, today());
    return d === 0 ? t("expiry.today") : d > 0 ? t("expiry.inDays", { n: d }) : t("expiry.since", { n: -d });
  };
}

/** Small chip under an item's name: its next expiry. */
export function ExpiryChip({ date }: { date: string }) {
  const { t, i18n } = useTranslation();
  const tone = expiryTone(date);
  return (
    <span className={cx("num mt-0.5 inline-flex items-center gap-1 rounded-full px-2 py-px text-xs font-semibold",
      tone === "red" ? "bg-rose-50 text-rose-700" : tone === "amber" ? "bg-amber-50 text-amber-800" : "bg-surface text-muted")}>
      <Icon name="expiry" className="size-3" />{t("expiry.short")} {fmtDay(date, i18n.language as "ar" | "fr")}
    </span>
  );
}

/** Best-before date and lot code, shown in the restock and delivery forms. */
export function ExpiryFields({ date, code, onDate, onCode }: { date: string; code: string; onDate: (s: string) => void; onCode: (s: string) => void }) {
  const { t } = useTranslation();
  return (
    <div data-tour="expiry-fields" className="grid grid-cols-2 gap-3 rounded-xl bg-surface p-3">
      <Field label={t("expiry.date")} hint={t("expiry.dateHint")}><Input type="date" min={today()} value={date} onChange={(e) => onDate(e.target.value)} /></Field>
      <Field label={`${t("expiry.lot")} (${t("common.optional")})`}><Input dir="ltr" value={code} onChange={(e) => onCode(e.target.value)} /></Field>
    </div>
  );
}

type Range = "expired" | "7" | "30" | "90" | "all";
const RANGE_DAYS: Record<Range, number | null> = { expired: -1, "7": 7, "30": 30, "90": 90, all: null };
// Listed explicitly: object keys that look like numbers would come first.
const RANGES: Range[] = ["expired", "7", "30", "90", "all"];

/** Inventory → Expiry: open lots by date, with the write-off. */
export function LotsView({ search, onChanged }: { search: string; onChanged: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const days = useDaysText();
  const canManage = useCan("inventory.manage");
  const [range, setRange] = useState<Range>("30");
  const [lots, reload] = useLoad(() => listLots(ctx(), { days: RANGE_DAYS[range], search }), [range, search]);
  const [writing, setWriting] = useState<LotRow | null>(null);
  const qty = (l: LotRow, n: number) => (l.weighed ? formatWeight(n, lang) : String(n));
  const value = (l: LotRow) => {
    const c = l.unit_cost ?? l.cost;
    return c == null ? null : l.weighed ? Math.round((c * l.remaining) / 1000) : c * l.remaining;
  };
  const atRisk = (lots ?? []).reduce((s, l) => s + (value(l) ?? 0), 0);

  return (
    <div data-tour="expiry-list">
      <div className="mb-3 flex flex-wrap items-center gap-1">
        {RANGES.map((r) => (
          <button key={r} onClick={() => setRange(r)} className={cx("rounded-full px-3 py-1 text-sm font-semibold", range === r ? "bg-brand-600 text-white" : "bg-white ring-1 ring-line hover:bg-slate-50")}>
            {t(`expiry.range.${r}`)}
          </button>
        ))}
        {lots && lots.length > 0 && <span className="ms-auto text-sm text-muted">{t("expiry.atRisk")}: <b className="num text-ink">{money(atRisk)}</b></span>}
      </div>
      <Table head={[t("common.name"), t("expiry.lot"), t("expiry.date"), t("expiry.left"), t("inventory.costValue"), ""]} empty={t("expiry.empty")}>
        {(lots ?? []).map((l) => {
          const tone = expiryTone(l.expires_on);
          return (
            <tr key={l.id} className="hover:bg-surface">
              <td className="px-3 py-2 font-semibold">{itemName(l, lang)}</td>
              <td className="num px-3 py-2 text-muted" dir="ltr">{l.code || "—"}</td>
              <td className="px-3 py-2">
                <span className="num me-2">{fmtDay(l.expires_on, lang)}</span>
                <Badge tone={tone}>{days(l.expires_on)}</Badge>
              </td>
              <td className="num px-3 py-2 text-lg font-bold">{qty(l, l.remaining)}<span className="ms-1 text-xs font-normal text-muted">/ {qty(l, l.qty)}</span></td>
              <td className="num px-3 py-2">{value(l) != null ? money(value(l)!) : "—"}</td>
              <td className="px-3 py-2 text-end">
                {canManage && <Button size="sm" variant={tone === "red" ? "primary" : "secondary"} onClick={() => setWriting(l)}>{t("expiry.writeOff")}</Button>}
              </td>
            </tr>
          );
        })}
      </Table>
      {writing && <WriteOffDialog lot={writing} onClose={() => setWriting(null)} onDone={() => { setWriting(null); reload(); onChanged(); }} />}
    </div>
  );
}

function WriteOffDialog({ lot, onClose, onDone }: { lot: LotRow; onClose: () => void; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const expired = daysUntil(lot.expires_on, today()) < 0;
  const [reason, setReason] = useState(expired ? t("expiry.reasonExpired") : "");
  const save = async () => {
    if (await attempt(() => writeOffLot(ctx(), actor(), { lotId: lot.id, reason }), t("common.saved"))) onDone();
  };
  const left = lot.weighed ? formatWeight(lot.remaining, lang) : String(lot.remaining);
  return (
    <Modal title={`${t("expiry.writeOff")} · ${itemName(lot, lang)}`} onClose={onClose}
      footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button data-primary variant="danger" disabled={!reason.trim()} onClick={save}>{t("expiry.writeOffN", { qty: left })}</Button></>}>
      <div className="space-y-3">
        <p className="text-sm text-muted">{t("expiry.writeOffHint", { qty: left, date: fmtDay(lot.expires_on, lang) })}</p>
        <Field label={t("common.reason")}><Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && reason.trim()) { e.preventDefault(); void save(); } }} /></Field>
      </div>
    </Modal>
  );
}
