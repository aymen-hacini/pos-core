import { useState } from "react";
import { useTranslation } from "react-i18next";
import { itemName, type Item } from "../core/catalog";
import { lineNames } from "../core/sales";
import { findSerial, isValidImei, normalizeSerial, warrantyUntil, type SerialLookup } from "../core/serials";
import { Badge, Button, Input, Modal, useMoney } from "./components/kit";
import { Icon } from "./components/icons";
import { ScanListener } from "./scanner";
import { ctx } from "./store";

/** "09/12/2027" in the UI language. */
export function fmtDay(day: string, lang: "ar" | "fr"): string {
  const [y, m, d] = day.split("-");
  void lang;
  return `${d}/${m}/${y}`;
}

/**
 * Checkout: asks the serial / IMEI of the unit being sold. Scanning the box's
 * barcode fills it; a 15-digit number that fails the IMEI check is flagged
 * (it can still be used: some serials are 15 digits without being IMEIs).
 */
export function SerialDialog({ item, warrantyMonths, onClose, onSerial }: {
  item: Item;
  warrantyMonths: number;
  onClose: () => void;
  onSerial: (serial: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const [raw, setRaw] = useState("");
  const sn = normalizeSerial(raw);
  const ok = sn.length >= 3 && sn.length <= 40;
  const imeiWarn = /^\d{15}$/.test(sn) && !isValidImei(sn);
  const until = warrantyUntil(new Date(), warrantyMonths);
  const submit = () => { if (ok) onSerial(sn); };
  return (
    <Modal
      title={itemName(item, lang)}
      onClose={onClose}
      footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" disabled={!ok} onClick={submit}>{t("serials.add")}</Button></>}
    >
      <ScanListener onScan={(code) => onSerial(normalizeSerial(code))} />
      <form data-tour="serial-dialog" className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="flex items-center justify-between text-sm text-muted">
          <span>{money(item.price)}</span>
          {until ? <Badge tone="green">{t("serials.warrantyUntil", { date: fmtDay(until, lang) })}</Badge> : <Badge>{t("serials.noWarranty")}</Badge>}
        </div>
        <label className="block space-y-1">
          <span className="text-sm font-medium text-muted">{t("serials.serial")}</span>
          <div className="relative">
            <Input autoFocus dir="ltr" className="num h-14 ps-11 text-xl tracking-wide" placeholder="35 123456 789012 3" value={raw} onChange={(e) => setRaw(e.target.value)} />
            <Icon name="barcode" className="absolute inset-y-0 start-3 my-auto size-6 text-muted" />
          </div>
          <span className={imeiWarn ? "block text-xs font-semibold text-amber-700" : "block text-xs text-muted"}>{imeiWarn ? t("serials.imeiCheck") : t("serials.hint")}</span>
        </label>
      </form>
    </Modal>
  );
}

/** Sales: who bought this serial, when, and is it still under warranty. */
export function WarrantyDialog({ onClose, onOpenSale }: { onClose: () => void; onOpenSale: (saleId: string) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<SerialLookup[] | null>(null);
  const search = async (v = q) => setRows(await findSerial(ctx(), v));
  const today = new Date().toISOString().slice(0, 10);
  return (
    <Modal wide title={t("serials.check")} onClose={onClose}>
      <ScanListener onScan={(code) => { setQ(code); void search(code); }} />
      <form data-tour="warranty-check" className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <Input autoFocus dir="ltr" className="num flex-1" placeholder={t("serials.searchPlaceholder")} value={q} onChange={(e) => setQ(e.target.value)} />
        <Button variant="primary" type="submit" disabled={normalizeSerial(q).length < 3}>{t("serials.find")}</Button>
      </form>
      {rows && rows.length === 0 && <p className="py-6 text-center text-muted">{t("serials.notFound")}</p>}
      <ul className="divide-y divide-line">
        {rows?.map((r) => {
          const n = lineNames(r.item_name);
          const covered = r.status === "sold" && r.warranty_until !== null && r.warranty_until >= today;
          return (
            <li key={r.sale_id + r.serial} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{lang === "ar" ? n.ar : n.fr}</div>
                <div className="num text-sm text-muted" dir="ltr">{r.serial}</div>
                <div className="text-sm text-muted">
                  {t("serials.soldOn", { date: fmtDay(r.sale_date.slice(0, 10), lang), number: r.sale_number })}
                  {r.customer_name && ` · ${r.customer_name}`}
                </div>
              </div>
              <div className="flex flex-col items-end gap-1">
                {r.status !== "sold"
                  ? <Badge tone="red">{t(`serials.status.${r.status}`)}</Badge>
                  : r.warranty_until
                    ? <Badge tone={covered ? "green" : "amber"}>{t(covered ? "serials.covered" : "serials.expired", { date: fmtDay(r.warranty_until, lang) })}</Badge>
                    : <Badge>{t("serials.noWarranty")}</Badge>}
                <Button size="sm" variant="ghost" onClick={() => onOpenSale(r.sale_id)}>{t("serials.openSale")}</Button>
              </div>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
