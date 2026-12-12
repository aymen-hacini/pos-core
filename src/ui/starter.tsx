import { useState } from "react";
import { useTranslation } from "react-i18next";
import { saveItem, type Item } from "../core/catalog";
import { loadStarterCatalog, type StarterCatalog } from "../core/starter";
import { attempt, Button, cx, Field, Modal, MoneyInput, Toggle, useLoad } from "./components/kit";
import { play } from "./sound";
import { actor, ctx, useCan, usePos } from "./store";

/** The grocery list ships in the app but loads only when asked (about 360 KB). */
let cache: Promise<StarterCatalog> | null = null;
export function starterData(): Promise<StarterCatalog> {
  cache ??= import("../data/starter-grocery.json").then((m) => m.default as StarterCatalog);
  return cache;
}

/** Businesses that sell packaged goods with barcodes get the starter list. */
export const STARTER_TYPES = new Set(["grocery", "boutique", "other"]);

/** Shelves to load, with how many products each brings. */
export function StarterDialog({ onClose, onLoaded }: { onClose: () => void; onLoaded: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const [data] = useLoad(starterData, []);
  const [off, setOff] = useState<Set<string>>(new Set(["other"]));
  const [busy, setBusy] = useState(false);
  const count = (i: number) => data?.items.filter((x) => x[3] === i).length ?? 0;
  const total = data ? data.categories.reduce((n, c, i) => n + (off.has(c.key) ? 0 : count(i)), 0) : 0;
  return (
    <Modal wide title={t("starter.title")} onClose={onClose} footer={<>
      <Button onClick={onClose}>{t("common.cancel")}</Button>
      <Button variant="primary" disabled={!data || !total || busy} onClick={async () => {
        setBusy(true);
        let res: Awaited<ReturnType<typeof loadStarterCatalog>> | undefined;
        const ok = await attempt(async () => { res = await loadStarterCatalog(ctx(), actor(), data!, { categories: data!.categories.map((c) => c.key).filter((k) => !off.has(k)) }); });
        setBusy(false);
        if (ok && res) {
          play("success");
          usePos.getState().toast("ok", t("starter.done", { added: res.added, skipped: res.skipped }));
          onLoaded();
        }
      }}>{busy ? t("starter.loading") : t("starter.load", { n: total })}</Button>
    </>}>
      <p className="mb-4 text-sm text-muted">{t("starter.hint")}</p>
      {!data ? <p className="py-8 text-center text-muted">{t("app.loading")}</p> : (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
          {data.categories.map((c, i) => {
            const on = !off.has(c.key);
            return (
              <button key={c.key} onClick={() => { const n = new Set(off); if (on) n.add(c.key); else n.delete(c.key); setOff(n); }}
                className={cx("flex items-center gap-2 rounded-xl p-3 text-start", on ? "bg-white ring-2 ring-brand-600" : "bg-surface text-muted ring-1 ring-line")}>
                <span className="size-3 shrink-0 rounded-full" style={{ background: c.color }} />
                <span className="min-w-0 flex-1 truncate font-semibold">{lang === "ar" ? c.ar : c.fr}</span>
                <span className="num text-sm">{count(i)}</span>
              </button>
            );
          })}
        </div>
      )}
      <p className="mt-4 text-xs text-muted">{t("starter.credit")}</p>
    </Modal>
  );
}

/** A product with no price yet, at the till: the cashier types it once, and it is kept for next time. */
export function PriceFirst({ item, onClose, onPriced }: { item: Item; onClose: () => void; onPriced: (price: number) => void }) {
  const { t, i18n } = useTranslation();
  const canSave = useCan("catalog.manage");
  const [price, setPrice] = useState<number | null>(null);
  const [keep, setKeep] = useState(canSave);
  const go = async () => {
    if (!price || price <= 0) return;
    if (keep && canSave) {
      const ok = await attempt(() => saveItem(ctx(), actor(), {
        id: item.id, category_id: item.category_id, name_ar: item.name_ar, name_fr: item.name_fr, kind: item.kind,
        price, cost: item.cost, barcode: item.barcode, color: item.color, icon: item.icon, active: !!item.active,
      }));
      if (!ok) return;
    }
    onPriced(price);
  };
  return (
    <Modal title={t("starter.priceTitle")} onClose={onClose} footer={<>
      <Button onClick={onClose}>{t("common.cancel")}</Button>
      <Button variant="primary" disabled={!price || price <= 0} onClick={() => void go()}>{t("common.confirm")}</Button>
    </>}>
      <div className="space-y-3">
        <div className="rounded-xl bg-surface px-3 py-2">
          <div className="font-bold">{i18n.language === "ar" ? item.name_ar : item.name_fr}</div>
          <div className="num text-sm text-muted" dir="ltr">{item.barcode}</div>
        </div>
        <Field label={t("common.price")} hint={t("starter.priceHint")}><MoneyInput autoFocus value={price} onChange={setPrice} onEnter={() => void go()} className="h-12 text-xl" /></Field>
        {canSave && <Toggle checked={keep} onChange={setKeep} label={t("starter.keepPrice")} />}
      </div>
    </Modal>
  );
}
