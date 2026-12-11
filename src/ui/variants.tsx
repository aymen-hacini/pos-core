import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { itemName, type Item } from "../core/catalog";
import { gridAxes, listVariants, parseList, saveVariants, SIZE_SETS, type Variant } from "../core/variants";
import { stockStatus } from "../modules/inventory";
import { attempt, Button, cx, Field, Input, Modal, MoneyInput, useLoad, useMoney } from "./components/kit";
import { Icon } from "./components/icons";
import { play } from "./sound";
import { actor, ctx } from "./store";

/**
 * Catalogue: the sizes and colours of a model. Type the sizes and colours (or
 * pick a ready-made size list); the grid shows every combination with its
 * price and barcode. A combination left out is taken off sale, not deleted.
 */
export function VariantsEditor({ item, onClose, onSaved }: { item: Item; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const lang = useTranslation().i18n.language as "ar" | "fr";
  const [saved] = useLoad(() => listVariants(ctx().db, item.id), [item.id]);
  const [sizesRaw, setSizesRaw] = useState<string | null>(null);
  const [colorsRaw, setColorsRaw] = useState<string | null>(null);
  const [cells, setCells] = useState<Map<string, { price: number; barcode: string; on: boolean }>>(new Map());
  const axes = saved ? gridAxes(saved) : { sizes: [], colors: [] };
  const sizes = sizesRaw === null ? axes.sizes.filter(Boolean) : parseList(sizesRaw);
  const colors = colorsRaw === null ? axes.colors.filter(Boolean) : parseList(colorsRaw);
  const key = (s: string, c: string) => `${s}\u0000${c}`;
  useEffect(() => {
    if (!saved) return;
    setCells(new Map(saved.map((v) => [key(v.size, v.color), { price: v.price, barcode: v.barcode ?? "", on: true }])));
  }, [saved]);
  const rowsS = sizes.length ? sizes : [""];
  const colsC = colors.length ? colors : [""];
  const combos = sizes.length || colors.length ? rowsS.flatMap((s) => colsC.map((c) => ({ s, c }))) : [];
  // A new size or colour starts ticked; a combination of saved ones that is missing was taken off on purpose.
  const cell = (s: string, c: string) => cells.get(key(s, c)) ?? { price: item.price, barcode: "", on: !(axes.sizes.includes(s) && axes.colors.includes(c)) };
  const setCell = (s: string, c: string, patch: Partial<{ price: number; barcode: string; on: boolean }>) =>
    setCells((m) => new Map(m).set(key(s, c), { ...cell(s, c), ...patch }));
  const chosen = combos.filter(({ s, c }) => cell(s, c).on);
  const label = (s: string, c: string) => [s, c].filter(Boolean).join(" / ");

  return (
    <Modal
      wide
      title={`${t("variants.title")} · ${itemName(item, lang)}`}
      onClose={onClose}
      footer={
        <>
          <span className="me-auto self-center text-sm text-muted">{t("variants.count", { count: chosen.length })}</span>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" onClick={async () => {
            const rows = chosen.map(({ s, c }) => ({ size: s, color: c, price: cell(s, c).price, barcode: cell(s, c).barcode || null }));
            if (await attempt(() => saveVariants(ctx(), actor(), item.id, rows), t("common.saved"))) onSaved();
          }}>{t("common.save")}</Button>
        </>
      }
    >
      <div data-tour="variants-editor" className="space-y-4">
        <p className="text-sm text-muted">{t("variants.intro")}</p>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label={t("variants.sizes")} hint={t("variants.listHint")}>
            <Input dir="ltr" placeholder="S, M, L, XL" value={sizesRaw ?? axes.sizes.filter(Boolean).join(", ")} onChange={(e) => setSizesRaw(e.target.value)} />
          </Field>
          <Field label={t("variants.colors")} hint={t("variants.listHint")}>
            <Input placeholder={t("variants.colorsPlaceholder")} value={colorsRaw ?? axes.colors.filter(Boolean).join(", ")} onChange={(e) => setColorsRaw(e.target.value)} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted">{t("variants.sizeSets")}</span>
          {Object.entries(SIZE_SETS).map(([k, list]) => (
            <Button key={k} size="sm" onClick={() => setSizesRaw(list.join(", "))}>{t(`variants.sets.${k}`)}</Button>
          ))}
        </div>
        {combos.length > 0 && (
          <div className="overflow-hidden rounded-xl ring-1 ring-line">
            <table className="w-full text-sm">
              <thead className="bg-surface text-muted">
                <tr>
                  <th className="w-10 px-3 py-2" />
                  <th className="px-3 py-2 text-start font-medium">{t("variants.variant")}</th>
                  <th className="w-36 px-3 py-2 text-start font-medium">{t("common.price")}</th>
                  <th className="px-3 py-2 text-start font-medium">{t("catalog.barcode")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {combos.map(({ s, c }) => {
                  const v = cell(s, c);
                  return (
                    <tr key={key(s, c)} className={cx(!v.on && "bg-surface/60 text-muted")}>
                      <td className="px-3 py-1.5"><input type="checkbox" className="size-5 accent-brand-600" checked={v.on} onChange={(e) => setCell(s, c, { on: e.target.checked })} /></td>
                      <td className="px-3 py-1.5 font-semibold">{label(s, c)}</td>
                      <td className="px-3 py-1.5"><MoneyInput value={v.price} onChange={(n) => setCell(s, c, { price: n ?? 0 })} /></td>
                      <td className="px-3 py-1.5">
                        <Input dir="ltr" className="num" disabled={!v.on} value={v.barcode} onChange={(e) => setCell(s, c, { barcode: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}

/**
 * Checkout: tapping a model opens its grid. Rows are colours, columns sizes;
 * each cell shows the stock when the shop counts it. Out-of-stock cells still
 * sell (the count can be behind), they are only greyed.
 */
export function VariantPicker({ item, items, stock, onClose, onPick }: {
  item: Item;
  items: Item[];
  stock: Map<string, { qty: number; min_qty: number }> | undefined;
  onClose: () => void;
  onPick: (variant: Item) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const [variants] = useLoad(() => listVariants(ctx().db, item.id), [item.id]);
  const byId = new Map(items.map((i) => [i.id, i]));
  const { sizes, colors } = gridAxes(variants ?? []);
  const find = (s: string, c: string): Variant | undefined => variants?.find((v) => v.size === s && v.color === c);
  const prices = new Set((variants ?? []).map((v) => v.price));
  const pick = (v: Variant) => { const it = byId.get(v.item_id); if (it) { play("tap"); onPick(it); } };
  return (
    <Modal wide={sizes.length > 4} title={itemName(item, lang)} onClose={onClose}>
      <div data-tour="variant-picker" className="space-y-2 overflow-x-auto">
        {prices.size === 1 && <p className="text-sm text-muted">{money([...prices][0]!)}</p>}
        <table className="w-full border-separate border-spacing-1.5">
          {/* Column heads only help when there are colour rows; a size-only grid labels its own cells. */}
          {sizes.some(Boolean) && colors.some(Boolean) && (
            <thead>
              <tr>
                {colors.some(Boolean) && <th />}
                {sizes.map((s) => <th key={s} className="text-sm font-bold">{s}</th>)}
              </tr>
            </thead>
          )}
          <tbody>
            {colors.map((c) => (
              <tr key={c}>
                {colors.some(Boolean) && <th className="pe-2 text-start text-sm font-bold whitespace-nowrap">{c}</th>}
                {sizes.map((s) => {
                  const v = find(s, c);
                  if (!v) return <td key={s} />;
                  const st = stock?.get(v.item_id);
                  const status = st ? stockStatus(st) : "ok";
                  return (
                    <td key={s}>
                      <button
                        onClick={() => pick(v)}
                        className={cx(
                          "flex h-16 w-full min-w-16 flex-col items-center justify-center rounded-xl border text-sm transition-colors hover:border-brand-600 hover:bg-brand-50",
                          status === "out" ? "border-line bg-surface text-muted" : "border-line bg-white",
                        )}
                      >
                        <span className="font-bold">{sizes.some(Boolean) ? s : c}</span>
                        {st && <span className={cx("num text-xs", status === "out" ? "text-rose-600" : status === "low" ? "text-amber-700" : "text-muted")}>{t("variants.left", { count: st.qty })}</span>}
                        {prices.size > 1 && <span className="num text-xs text-muted">{money(v.price)}</span>}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {(variants?.length ?? 0) === 0 && <p className="py-4 text-center text-muted"><Icon name="catalog" className="me-1 inline size-4" />{t("variants.none")}</p>}
      </div>
    </Modal>
  );
}
