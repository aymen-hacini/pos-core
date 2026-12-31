import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { itemName } from "../../core/catalog";
import { formatWeight, parseWeightInput } from "../../core/weight";
import { photoMap } from "../../core/photos";
import { BARCODE_KEY } from "../../modules/barcode";
import { EXPIRY_KEY, expirySummary, nextExpiryMap, receiveLot } from "../../modules/expiry";
import { ExpiryChip, ExpiryFields, LotsView, SOON_DAYS } from "../expiry";
import {
  adjustStock, countStock, itemMovements, listStock, restock, setStockSettings, stockStatus, stockValue, type StockRow, type StockStatus,
} from "../../modules/inventory";
import { attempt, Badge, Button, cx, Field, fmtDateTime, Input, Modal, MoneyInput, Page, Select, Stat, Table, Toggle, useLoad, useMoney } from "../components/kit";
import { Icon } from "../components/icons";
import { useScanner } from "../scanner";
import { ExportButtons, exportSubtitle } from "../export";
import { play } from "../sound";
import { actor, ctx, useCan, usePos } from "../store";
import { ReorderDialog } from "../reorder";

type Filter = "all" | "tracked" | "alert" | "expiry";
type Action = "restock" | "count" | "adjust" | "settings" | "history";

const TONE: Record<StockStatus, "green" | "amber" | "red"> = { ok: "green", low: "amber", out: "red" };

/** Quantities of weighed goods are grams: show them as kg / g. */
function useQty(row: { weighed: number }) {
  const { i18n } = useTranslation();
  return (n: number, signed = false) => {
    const text = row.weighed ? formatWeight(n, i18n.language as "ar" | "fr") : String(n);
    return signed && n > 0 ? `+${text}` : text;
  };
}

/** Number input in units, or in kg (stored as grams) for weighed goods. */
function QtyInput({ row, value, onChange, onEnter, autoFocus }: { row: { weighed: number }; value: number | null; onChange: (n: number | null) => void; onEnter?: () => void; autoFocus?: boolean }) {
  const { t } = useTranslation();
  const [raw, setRaw] = useState(value === null ? "" : String(value / 1000).replace(".", ","));
  if (!row.weighed) return <MoneyInput autoFocus={autoFocus} value={value} onChange={onChange} onEnter={onEnter} />;
  return (
    <div className="relative">
      <Input autoFocus={autoFocus} dir="ltr" inputMode="decimal" className="num pe-10" value={raw}
        onChange={(e) => { setRaw(e.target.value); onChange(e.target.value.trim() === "" ? null : (parseWeightInput(e.target.value) ?? (/^0+([.,]0*)?$/.test(e.target.value.trim()) ? 0 : null))); }}
        onKeyDown={(e) => { if (e.key === "Enter" && onEnter) { e.preventDefault(); onEnter(); } }} />
      <span className="absolute inset-y-0 end-3 grid place-items-center text-sm text-muted">{t("weight.kg")}</span>
    </div>
  );
}

const PAGE = 200;

export function Inventory() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const canManage = useCan("inventory.manage");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("tracked");
  // Thousands of rows with five buttons each take seconds to draw: show the first ones, more on demand.
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [q, filter]);
  const [rows, reload] = useLoad(() => listStock(ctx(), { search: q }), [q]);
  const [value, reloadValue] = useLoad(() => stockValue(ctx()), []);
  const [open, setOpen] = useState<{ row: StockRow; action: Action } | null>(null);
  const [reorder, setReorder] = useState(false);
  const [photos] = useLoad(() => photoMap(ctx().db), []);
  const barcodeOn = usePos((s) => s.modules.has(BARCODE_KEY));
  const expiryOn = usePos((s) => s.modules.has(EXPIRY_KEY));
  const [expiries, reloadExpiries] = useLoad(() => (expiryOn ? nextExpiryMap(ctx().db) : Promise.resolve(new Map<string, string>())), [expiryOn]);
  const [summary, reloadSummary] = useLoad(() => (expiryOn ? expirySummary(ctx(), SOON_DAYS) : Promise.resolve(null)), [expiryOn]);
  // Delivery day: scan each carton to receive it.
  useScanner((code) => {
    const row = rows?.find((r) => r.barcode === code);
    if (!row) return usePos.getState().toast("error", `${t("checkout.unknownBarcode")}: ${code}`);
    play("tap");
    setOpen({ row, action: canManage ? "restock" : "history" });
  }, barcodeOn && !open);
  const done = () => { setOpen(null); reload(); reloadValue(); reloadExpiries(); reloadSummary(); };

  const all = rows ?? [];
  const alerts = all.filter((r) => r.track_stock && stockStatus(r) !== "ok");
  const shown = filter === "all" ? all : filter === "alert" ? alerts : all.filter((r) => r.track_stock);

  return (
    <Page
      title={t("inventory.title")}
      actions={<>
        {barcodeOn && canManage && <span data-tour="inventory-scan" className="hidden items-center gap-1.5 text-sm text-muted lg:flex"><Icon name="barcode" className="size-4" />{t("inventory.scanToRestock")}</span>}
        <Input data-search className="w-56" placeholder={t("common.search")} value={q} onChange={(e) => setQ(e.target.value)} />
        {canManage && <Button hotkey="Alt+O" data-tour="reorder" variant="primary" onClick={() => setReorder(true)}><Icon name="truck" className="size-4" /> {t("reorder.button")}</Button>}
        <ExportButtons disabled={!rows} base={t("inventory.title")} build={() => ({
          title: t("inventory.title"), dir: lang === "ar" ? "rtl" : "ltr", subtitle: exportSubtitle(t(`inventory.filter.${filter}`)),
          summary: value ? [
            { label: t("inventory.units"), value: value.units, kind: "int" },
            { label: t("inventory.costValue"), value: value.costValue, kind: "money" },
            { label: t("inventory.retailValue"), value: value.retailValue, kind: "money" },
            { label: t("inventory.alerts"), value: alerts.length, kind: "int" },
          ] : undefined,
          tables: [{
            title: t("inventory.title"),
            head: [t("common.name"), ...(barcodeOn ? [t("catalog.barcode")] : []), t("inventory.onHand"), t("inventory.minQty"), t("common.status"), t("common.cost"), t("common.price"), t("inventory.costValue")],
            kinds: ["text", ...(barcodeOn ? ["text" as const] : []), "text", "text", "text", "money", "money", "money"],
            rows: shown.map((r) => [
              itemName(r, lang), ...(barcodeOn ? [r.barcode ?? ""] : []),
              // Weighed goods export in kg.
              r.track_stock ? (r.weighed ? r.qty / 1000 : r.qty) : null, r.track_stock ? (r.weighed ? r.min_qty / 1000 : r.min_qty) : null,
              r.track_stock ? t(`inventory.status.${stockStatus(r)}`) : t("inventory.untracked"),
              r.cost, r.price, r.track_stock && r.cost != null && r.qty > 0 ? (r.weighed ? Math.round((r.cost * r.qty) / 1000) : r.cost * r.qty) : null,
            ]),
          }],
        })} />
      </>}
    >
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("inventory.units")} value={value?.units ?? "…"} />
        <Stat label={t("inventory.costValue")} value={value ? money(value.costValue) : "…"} tone="money" />
        <Stat label={t("inventory.retailValue")} value={value ? money(value.retailValue) : "…"} />
        <Stat label={t("inventory.alerts")} value={alerts.length} tone={alerts.length ? "bad" : "good"} />
      </div>
      {value && value.missingCost > 0 && <p className="mb-3 text-sm text-amber-800">{t("inventory.missingCost", { count: value.missingCost })}</p>}

      <div className="mb-3 flex gap-1">
        {(["tracked", "alert", "all", ...(expiryOn ? ["expiry"] : [])] as Filter[]).map((f) => {
          const n = f === "alert" ? alerts.length : f === "expiry" && summary ? summary.expired + summary.soon : 0;
          return (
            <button key={f} data-tour={f === "expiry" ? "expiry-tab" : undefined} onClick={() => setFilter(f)} className={cx("rounded-full px-4 py-1.5 text-sm font-semibold", filter === f ? "bg-ink text-white" : "bg-white ring-1 ring-line hover:bg-slate-50")}>
              {t(`inventory.filter.${f}`)}{n > 0 && <span className={cx("num ms-1.5", f === "expiry" && summary?.expired ? "rounded-full bg-rose-600 px-1.5 text-white" : "")}>{n}</span>}
            </button>
          );
        })}
      </div>

      {filter === "expiry" ? <LotsView search={q} onChanged={done} /> : <Table
        head={[t("common.name"), t("inventory.onHand"), t("inventory.minQty"), t("common.status"), t("common.cost"), t("inventory.lastMove"), ""]}
        empty={filter === "tracked" ? t("inventory.emptyTracked") : t("inventory.empty")}
      >
        {shown.slice(0, limit).map((r) => {
          const status = stockStatus(r);
          return (
            <tr key={r.item_id} className="hover:bg-surface">
              <td className="px-3 py-2 font-semibold">
                <span className="flex items-center gap-2.5">
                  {photos?.get(r.item_id) ? <img src={photos.get(r.item_id)} alt="" className="size-9 shrink-0 rounded-lg object-cover ring-1 ring-line" /> : <span className="size-9 shrink-0 rounded-lg bg-surface" />}
                  <span className="min-w-0">
                    <span className="block truncate">{itemName(r, lang)}</span>
                    {barcodeOn && r.barcode && <span className="num block text-xs font-normal text-muted">{r.barcode}</span>}
                    {expiries?.get(r.item_id) && <ExpiryChip date={expiries.get(r.item_id)!} />}
                  </span>
                </span>
              </td>
              <td className={cx("num px-3 py-2 text-lg font-bold", r.track_stock === 1 && status === "out" && "text-rose-700")}>{r.track_stock ? (r.weighed ? formatWeight(r.qty, lang) : r.qty) : "—"}</td>
              <td className="num px-3 py-2">{r.track_stock ? (r.weighed ? formatWeight(r.min_qty, lang) : r.min_qty) : "—"}</td>
              <td className="px-3 py-2">{r.track_stock ? <Badge tone={TONE[status]}>{t(`inventory.status.${status}`)}</Badge> : <Badge>{t("inventory.untracked")}</Badge>}</td>
              <td className="num px-3 py-2">{r.cost != null ? money(r.cost) : "—"}</td>
              <td className="px-3 py-2 text-muted">{r.last_movement_at ? fmtDateTime(r.last_movement_at) : "—"}</td>
              <td className="px-3 py-2">
                <div className="flex justify-end gap-1">
                  {canManage && <Button size="sm" variant="primary" onClick={() => setOpen({ row: r, action: "restock" })}><Icon name="plus" className="size-4" />{t("inventory.restock")}</Button>}
                  {canManage && <Button size="sm" onClick={() => setOpen({ row: r, action: "count" })}>{t("inventory.count")}</Button>}
                  {canManage && <Button size="sm" onClick={() => setOpen({ row: r, action: "adjust" })}>{t("inventory.adjust")}</Button>}
                  {canManage && <Button size="sm" variant="ghost" title={t("inventory.settings")} onClick={() => setOpen({ row: r, action: "settings" })}><Icon name="settings" className="size-4" /></Button>}
                  <Button size="sm" variant="ghost" title={t("inventory.history")} onClick={() => setOpen({ row: r, action: "history" })}><Icon name="sales" className="size-4" /></Button>
                </div>
              </td>
            </tr>
          );
        })}
      </Table>}
      {filter !== "expiry" && shown.length > limit && (
        <div className="mt-3 text-center">
          <Button size="sm" onClick={() => setLimit(limit + PAGE)}>{t("starter.more", { shown: limit, total: shown.length })}</Button>
        </div>
      )}

      {reorder && <ReorderDialog onClose={() => setReorder(false)} />}
      {open?.action === "restock" && <RestockDialog row={open.row} onClose={() => setOpen(null)} onDone={done} />}
      {open?.action === "count" && <CountDialog row={open.row} onClose={() => setOpen(null)} onDone={done} />}
      {open?.action === "adjust" && <AdjustDialog row={open.row} onClose={() => setOpen(null)} onDone={done} />}
      {open?.action === "settings" && <SettingsDialog row={open.row} onClose={() => setOpen(null)} onDone={done} />}
      {open?.action === "history" && <HistoryDialog row={open.row} onClose={() => setOpen(null)} />}
    </Page>
  );
}

function useTitle(row: StockRow, key: string) {
  const { t, i18n } = useTranslation();
  return `${t(key)} · ${itemName(row, i18n.language as "ar" | "fr")}`;
}

function Footer({ onClose, onSave, disabled }: { onClose: () => void; onSave: () => void; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <Button onClick={onClose}>{t("common.cancel")}</Button>
      <Button variant="primary" disabled={disabled} onClick={onSave}>{t("common.save")}</Button>
    </>
  );
}

function RestockDialog({ row, onClose, onDone }: { row: StockRow; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const fq = useQty(row);
  const [qty, setQty] = useState<number | null>(null);
  const [cost, setCost] = useState<number | null>(row.cost);
  const [note, setNote] = useState("");
  const expiryOn = usePos((s) => s.modules.has(EXPIRY_KEY));
  const [expiresOn, setExpiresOn] = useState("");
  const [lot, setLot] = useState("");
  const save = async () => {
    const run = expiresOn
      ? () => receiveLot(ctx(), actor(), { itemId: row.item_id, qty: qty ?? 0, unitCost: cost, note, expiresOn, code: lot })
      : () => restock(ctx(), actor(), { itemId: row.item_id, qty: qty ?? 0, unitCost: cost, note });
    if (await attempt(run, t("common.saved"))) onDone();
  };
  return (
    <Modal title={useTitle(row, "inventory.restock")} onClose={onClose} footer={<Footer onClose={onClose} onSave={save} disabled={!qty} />}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("inventory.qtyReceived")}><QtyInput row={row} autoFocus value={qty} onChange={setQty} onEnter={save} /></Field>
          <Field label={`${t("inventory.unitCost")} (${t("common.optional")})`} hint={t("inventory.unitCostHint")}><MoneyInput value={cost} onChange={setCost} /></Field>
        </div>
        {expiryOn && <ExpiryFields date={expiresOn} code={lot} onDate={setExpiresOn} onCode={setLot} />}
        <Field label={`${t("common.note")} (${t("common.optional")})`}><Input value={note} placeholder={t("inventory.notePlaceholder")} onChange={(e) => setNote(e.target.value)} /></Field>
        {qty ? <p className="text-sm text-muted">{t("inventory.after", { qty: fq(row.qty + qty) })}</p> : null}
      </div>
    </Modal>
  );
}

function CountDialog({ row, onClose, onDone }: { row: StockRow; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const fq = useQty(row);
  const [counted, setCounted] = useState<number | null>(null);
  const diff = counted === null ? 0 : counted - row.qty;
  const save = async () => {
    if (counted === null) return;
    if (await attempt(() => countStock(ctx(), actor(), { itemId: row.item_id, counted }), t("common.saved"))) onDone();
  };
  return (
    <Modal title={useTitle(row, "inventory.count")} onClose={onClose} footer={<Footer onClose={onClose} onSave={save} disabled={counted === null} />}>
      <div className="space-y-3">
        <p className="text-sm text-muted">{t("inventory.countHint")}</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("inventory.expected")}><div className="num flex h-10 items-center text-lg font-bold">{fq(row.qty)}</div></Field>
          <Field label={t("inventory.counted")}><QtyInput row={row} autoFocus value={counted} onChange={setCounted} onEnter={save} /></Field>
        </div>
        {counted !== null && (
          <p className={cx("num font-semibold", diff < 0 ? "text-rose-700" : diff > 0 ? "text-brand-700" : "text-muted")}>
            {t("inventory.difference")}: {fq(diff, true)}
          </p>
        )}
      </div>
    </Modal>
  );
}

function AdjustDialog({ row, onClose, onDone }: { row: StockRow; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const fq = useQty(row);
  const [dir, setDir] = useState<"out" | "in">("out");
  const [qty, setQty] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const delta = (qty ?? 0) * (dir === "out" ? -1 : 1);
  const save = async () => {
    if (await attempt(() => adjustStock(ctx(), actor(), { itemId: row.item_id, delta, reason }), t("common.saved"))) onDone();
  };
  const presets = ["broken", "expired", "ownUse", "gift", "lost"] as const;
  return (
    <Modal title={useTitle(row, "inventory.adjust")} onClose={onClose} footer={<Footer onClose={onClose} onSave={save} disabled={!qty || !reason.trim()} />}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("inventory.direction")}>
            <Select value={dir} onChange={(e) => setDir(e.target.value as "out" | "in")}>
              <option value="out">{t("inventory.remove")}</option>
              <option value="in">{t("inventory.add")}</option>
            </Select>
          </Field>
          <Field label={t("common.qty")}><QtyInput row={row} autoFocus value={qty} onChange={setQty} /></Field>
        </div>
        <Field label={t("common.reason")}>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-1.5">
          {presets.map((p) => (
            <button key={p} onClick={() => setReason(t(`inventory.reasons.${p}`))} className="rounded-full bg-surface px-3 py-1 text-sm hover:bg-slate-200">{t(`inventory.reasons.${p}`)}</button>
          ))}
        </div>
        {qty ? <p className="text-sm text-muted">{t("inventory.after", { qty: fq(row.qty + delta) })}</p> : null}
      </div>
    </Modal>
  );
}

function SettingsDialog({ row, onClose, onDone }: { row: StockRow; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [track, setTrack] = useState(row.track_stock === 1);
  const [min, setMin] = useState<number | null>(row.min_qty);
  const save = async () => {
    if (await attempt(() => setStockSettings(ctx(), actor(), row.item_id, { track, minQty: min ?? 0 }), t("common.saved"))) onDone();
  };
  return (
    <Modal title={useTitle(row, "inventory.settings")} onClose={onClose} footer={<Footer onClose={onClose} onSave={save} />}>
      <div className="space-y-4">
        <Toggle checked={track} onChange={setTrack} label={t("inventory.track")} />
        <Field label={t("inventory.minQty")} hint={t("inventory.minQtyHint")}><QtyInput row={row} value={min} onChange={setMin} /></Field>
      </div>
    </Modal>
  );
}

function HistoryDialog({ row, onClose }: { row: StockRow; onClose: () => void }) {
  const { t } = useTranslation();
  const fq = useQty(row);
  const money = useMoney();
  const [moves] = useLoad(() => itemMovements(ctx(), row.item_id), [row.item_id]);
  return (
    <Modal wide title={useTitle(row, "inventory.history")} onClose={onClose}>
      <Table head={[t("common.date"), t("inventory.kind"), t("common.qty"), t("inventory.onHand"), t("common.cost"), t("common.note")]} empty={t("inventory.noMoves")}>
        {(moves ?? []).map((m) => (
          <tr key={m.id}>
            <td className="px-3 py-1.5 text-muted">{fmtDateTime(m.created_at)}</td>
            <td className="px-3 py-1.5">{t(`inventory.kinds.${m.kind}`)}{m.sale_number && <span className="num ms-1 text-muted">{m.sale_number}</span>}</td>
            <td className={cx("num px-3 py-1.5 font-semibold", m.qty_delta < 0 ? "text-rose-700" : "text-brand-700")}>{fq(m.qty_delta, true)}</td>
            <td className="num px-3 py-1.5">{fq(m.balance)}</td>
            <td className="num px-3 py-1.5">{m.unit_cost != null ? money(m.unit_cost) : ""}</td>
            <td className="px-3 py-1.5 text-muted">{[m.staff_name, m.note].filter(Boolean).join(" · ")}</td>
          </tr>
        ))}
      </Table>
    </Modal>
  );
}
