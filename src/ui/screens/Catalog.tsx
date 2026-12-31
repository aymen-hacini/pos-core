import { useState } from "react";
import { useTranslation } from "react-i18next";
import { deleteCategory, deleteItem, findItemByBarcode, itemName, listCategories, listItems, saveCategory, saveItem, type Category, type Item } from "../../core/catalog";
import { getItemPhoto, photoMap, setItemPhoto } from "../../core/photos";
import { itemOptionGroups, listOptionGroups, setItemOptionGroups, type OptionGroup } from "../../core/options";
import { serialRules, setSerialRule } from "../../core/serials";
import { variantIndex } from "../../core/variants";
import { setWeighed, weighedMap } from "../../core/weight";
import { BARCODE_KEY, isValidGs1, nextInternalBarcode, normalizeBarcode } from "../../modules/barcode";
import { getServiceDuration, setServiceDuration, SERVICES_KEY } from "../../modules/services";
import { isUnpriced } from "../../core/starter";
import { STARTER_TYPES, StarterDialog } from "../starter";
import { attempt, Badge, Button, cx, Field, Input, Modal, MoneyInput, Page, Select, Table, Toggle, useLoad, useMoney, rowProps } from "../components/kit";
import { Icon } from "../components/icons";
import { PhotoPicker } from "../components/PhotoPicker";
import { ExportButtons, exportSubtitle } from "../export";
import { OptionGroupsDialog } from "../options";
import { VariantsEditor } from "../variants";
import { ScanListener, useScanner } from "../scanner";
import { play } from "../sound";
import { actor, ctx, usePos } from "../store";

const COLORS = ["#2563eb", "#16a34a", "#9333ea", "#ea580c", "#db2777", "#0891b2", "#ca8a04", "#64748b", "#dc2626", "#0f766e"];

export function Catalog() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const [cats, reloadCats] = useLoad(() => listCategories(ctx()), []);
  const [cat, setCat] = useState<string | "all" | "none">("all");
  const [q, setQ] = useState("");
  const [items, reloadItems] = useLoad(() => listItems(ctx(), { includeInactive: true, search: q }), [q]);
  const [editItem, setEditItem] = useState<Partial<Item> | null>(null);
  const [editCat, setEditCat] = useState<Partial<Category> | null>(null);
  const [photos, reloadPhotos] = useLoad(() => photoMap(ctx().db), []);
  const barcodeOn = usePos((s) => s.modules.has(BARCODE_KEY));
  const [scanning, setScanning] = useState(false);
  const [groups, reloadGroups] = useLoad(() => listOptionGroups(ctx()), []);
  const [showOptions, setShowOptions] = useState(false);
  const [variants, reloadVariants] = useLoad(() => variantIndex(ctx()), []);
  const [variantsFor, setVariantsFor] = useState<Item | null>(null);
  const businessType = usePos((s) => s.shop?.business_type ?? "");
  const [starter, setStarter] = useState(false);
  const [unpricedOnly, setUnpricedOnly] = useState(false);
  const [limit, setLimit] = useState(300);
  /** A scanned code opens that product, or a new product with the code filled in. */
  const onCode = async (raw: string) => {
    const code = normalizeBarcode(raw);
    if (!code) return;
    setScanning(false);
    play("tap");
    const found = await findItemByBarcode(ctx(), code);
    setEditItem(found ?? { category_id: cat !== "all" && cat !== "none" ? cat : null, kind: "product", price: 0, barcode: code });
  };
  useScanner(onCode, barcodeOn && !editItem && !editCat && !scanning);
  // Sizes and colours are edited from their model, so the list shows the model only.
  const shown = (items ?? []).filter((i) => !variants?.children.has(i.id) && (!unpricedOnly || isUnpriced(i)) && (cat === "all" || (cat === "none" ? !i.category_id : i.category_id === cat)));
  const unpriced = (items ?? []).filter(isUnpriced).length;

  return (
    <Page
      title={t("catalog.title")}
      actions={
        <>
          <Input data-search className="w-56" placeholder={t("common.search")} value={q} onChange={(e) => setQ(e.target.value)} />
          <ExportButtons disabled={!items} base={t("catalog.title")} build={() => {
            const catName = (id: string | null) => { const c = cats?.find((x) => x.id === id); return c ? (lang === "ar" ? c.name_ar : c.name_fr) : ""; };
            return {
              title: t("catalog.title"), dir: lang === "ar" ? "rtl" : "ltr", subtitle: exportSubtitle(),
              tables: [{
                title: t("catalog.title"),
                head: [t("common.name"), t("catalog.kind"), t("common.category"), t("catalog.barcode"), t("common.cost"), t("common.price"), t("common.status")],
                kinds: ["text", "text", "text", "text", "money", "money", "text"],
                rows: shown.map((i) => [itemName(i, lang), t(`catalog.${i.kind}`), catName(i.category_id), i.barcode ?? "", i.cost, i.price, t(i.active ? "common.active" : "common.inactive")]),
              }],
            };
          }} />
          {STARTER_TYPES.has(businessType) && <Button hotkey="Alt+L" data-tour="starter-open" onClick={() => setStarter(true)}><Icon name="download" className="size-4" /> {t("starter.button")}</Button>}
          {barcodeOn && <Button hotkey="Alt+S" data-tour="scan-add" onClick={() => setScanning(true)}><Icon name="scan" className="size-4" /> {t("catalog.scanAdd")}</Button>}
          <Button hotkey="Alt+O" data-tour="options-open" onClick={() => setShowOptions(true)}><Icon name="options" className="size-4" /> {t("options.title")}</Button>
          <Button hotkey="Alt+C" onClick={() => setEditCat({})}><Icon name="plus" className="size-4" /> {t("catalog.newCategory")}</Button>
          <Button hotkey="Alt+N|Insert" data-tour="item-add" variant="primary" onClick={() => setEditItem({ category_id: cat !== "all" && cat !== "none" ? cat : null, kind: "service", price: 0 })}><Icon name="plus" className="size-4" /> {t("catalog.newItem")}</Button>
        </>
      }
    >
      <div className="flex gap-5">
        <aside data-tour="categories" className="w-56 shrink-0 space-y-1">
          <CatButton active={cat === "all"} onClick={() => setCat("all")} label={t("common.all")} />
          {cats?.map((c) => (
            <div key={c.id} className="group flex items-center gap-1">
              <CatButton active={cat === c.id} onClick={() => setCat(c.id)} label={lang === "ar" ? c.name_ar : c.name_fr} color={c.color} />
              <button aria-label={`${t("common.edit")} · ${lang === "ar" ? c.name_ar : c.name_fr}`} className="rounded px-1 text-muted opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => setEditCat(c)}><Icon name="edit" className="size-4" /></button>
            </div>
          ))}
          <CatButton active={cat === "none"} onClick={() => setCat("none")} label={t("catalog.noCategory")} />
        </aside>
        <div className="min-w-0 flex-1">
          {(unpriced > 0 || unpricedOnly) && (
            <div className="mb-3 flex items-center gap-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
              <span className="flex-1">{t("starter.unpricedBanner", { count: unpriced })}</span>
              <Toggle checked={unpricedOnly} onChange={setUnpricedOnly} label={t("starter.unpricedOnly")} />
            </div>
          )}
          <Table tour="items-table" head={[t("common.name"), t("catalog.kind"), t("common.category"), ...(barcodeOn ? [t("catalog.barcode")] : []), t("common.price"), t("common.status")]}>
            {shown.slice(0, limit).map((i) => (
              <tr key={i.id} {...rowProps(() => setEditItem(i))}>
                <td className="px-3 py-2 font-semibold">
                  <span className="flex items-center gap-2.5">
                    {photos?.get(i.id)
                      ? <img src={photos.get(i.id)} alt="" className="size-9 shrink-0 rounded-lg object-cover ring-1 ring-line" />
                      : <span className="grid size-9 shrink-0 place-items-center"><span className="size-3 rounded-full" style={{ background: i.color }} /></span>}
                    {itemName(i, lang)}
                    {variants?.models.get(i.id) ? <Badge tone="blue">{t("variants.count", { count: variants.models.get(i.id) })}</Badge> : null}
                  </span>
                </td>
                <td className="px-3 py-2">{t(`catalog.${i.kind}`)}</td>
                <td className="px-3 py-2">{(() => { const c = cats?.find((x) => x.id === i.category_id); return c ? (lang === "ar" ? c.name_ar : c.name_fr) : "—"; })()}</td>
                {barcodeOn && <td className="num px-3 py-2 text-sm text-muted" dir="ltr">{i.barcode ?? "—"}</td>}
                <td className="num px-3 py-2">{isUnpriced(i) ? <Badge tone="amber">{t("starter.noPrice")}</Badge> : money(i.price)}</td>
                <td className="px-3 py-2">{i.active ? <Badge tone="green">{t("common.active")}</Badge> : <Badge>{t("common.inactive")}</Badge>}</td>
              </tr>
            ))}
          </Table>
          {shown.length > limit && (
            <div className="mt-3 text-center">
              <Button size="sm" onClick={() => setLimit(limit + 500)}>{t("starter.more", { shown: limit, total: shown.length })}</Button>
            </div>
          )}
        </div>
      </div>
      {starter && <StarterDialog onClose={() => setStarter(false)} onLoaded={() => { setStarter(false); reloadCats(); reloadItems(); }} />}
      {editItem && <ItemEditor value={editItem} categories={cats ?? []} groups={groups ?? []} variantCount={editItem.id ? variants?.models.get(editItem.id) ?? 0 : 0}
        onVariants={(it) => { setEditItem(null); reloadItems(); setVariantsFor(it); }}
        onClose={() => setEditItem(null)} onSaved={() => { setEditItem(null); reloadItems(); reloadPhotos(); }} />}
      {variantsFor && <VariantsEditor item={variantsFor} onClose={() => setVariantsFor(null)} onSaved={() => { setVariantsFor(null); reloadItems(); reloadVariants(); }} />}
      {showOptions && <OptionGroupsDialog groups={groups ?? []} onClose={() => setShowOptions(false)} onChanged={reloadGroups} />}
      {scanning && <ScanDialog onClose={() => setScanning(false)} onCode={onCode} />}
      {editCat && <CategoryEditor value={editCat} onClose={() => setEditCat(null)} onSaved={() => { setEditCat(null); reloadCats(); reloadItems(); }} />}
    </Page>
  );
}

function CatButton({ active, onClick, label, color }: { active: boolean; onClick: () => void; label: string; color?: string }) {
  return (
    <button onClick={onClick} className={cx("flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start font-semibold", active ? "bg-ink text-white" : "hover:bg-white")}>
      {color && <span className="size-3 rounded-full" style={{ background: color }} />}
      {label}
    </button>
  );
}

function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {COLORS.map((c) => (
        <button key={c} onClick={() => onChange(c)} className={cx("size-8 rounded-full border-4", value === c ? "border-ink" : "border-white")} style={{ background: c }} />
      ))}
    </div>
  );
}

function ItemEditor({ value, categories, groups, variantCount, onVariants, onClose, onSaved }: { value: Partial<Item>; categories: Category[]; groups: OptionGroup[]; variantCount: number; onVariants: (item: Item) => void; onClose: () => void; onSaved: () => void }) {
  const { t, i18n } = useTranslation();
  const servicesOn = usePos((s) => s.modules.has(SERVICES_KEY));
  const barcodeOn = usePos((s) => s.modules.has(BARCODE_KEY));
  const [savedPhoto] = useLoad(() => (value.id ? getItemPhoto(ctx().db, value.id) : Promise.resolve(null)), [value.id]);
  const [photo, setPhoto] = useState<string | null | undefined>(undefined);
  const shownPhoto = photo === undefined ? savedPhoto ?? null : photo;
  const [v, setV] = useState({
    name_ar: value.name_ar ?? "",
    name_fr: value.name_fr ?? "",
    kind: value.kind ?? "service",
    price: value.price ?? 0,
    cost: value.cost ?? null,
    category_id: value.category_id ?? null,
    barcode: value.barcode ?? "",
    color: value.color ?? categories.find((c) => c.id === value.category_id)?.color ?? COLORS[0]!,
    active: value.active === undefined ? true : value.active === 1,
  });
  const [duration] = useLoad(() => (value.id ? getServiceDuration(ctx(), value.id) : Promise.resolve(0)), [value.id]);
  const [dur, setDur] = useState<number | null>(null);
  const [savedWeight] = useLoad(async () => (value.id ? (await weighedMap(ctx())).get(value.id) : undefined), [value.id]);
  const [weight, setWeight] = useState<{ on: boolean; plu: string } | null>(null);
  const w = weight ?? { on: savedWeight !== undefined, plu: savedWeight ?? "" };
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV({ ...v, [k]: val });
  const [savedGroups] = useLoad(async () => (value.id ? (await itemOptionGroups(ctx().db, value.id)).map((g) => g.id) : []), [value.id]);
  const [pickedGroups, setPickedGroups] = useState<string[] | null>(null);
  const [savedSerial] = useLoad(async () => (value.id ? (await serialRules(ctx())).get(value.id) : undefined), [value.id]);
  const [serial, setSerial] = useState<{ on: boolean; months: number } | null>(null);
  const sr = serial ?? { on: savedSerial !== undefined, months: savedSerial ?? 12 };
  const itemGroups = pickedGroups ?? savedGroups ?? [];
  const toggleGroup = (id: string) => setPickedGroups(itemGroups.includes(id) ? itemGroups.filter((g) => g !== id) : [...itemGroups, id]);

  return (
    <Modal
      title={value.id ? t("common.edit") : t("catalog.newItem")}
      onClose={onClose}
      footer={
        <>
          {value.id && <Button variant="ghost" className="me-auto text-rose-600" onClick={async () => { if (await attempt(() => deleteItem(ctx(), actor(), value.id!))) onSaved(); }}>{t("common.delete")}</Button>}
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={!(v.name_ar.trim() || v.name_fr.trim())} onClick={async () => {
            const ok = await attempt(async () => {
              const id = await saveItem(ctx(), actor(), { ...v, id: value.id, barcode: normalizeBarcode(v.barcode) || null });
              if (photo !== undefined && photo !== (savedPhoto ?? null)) await setItemPhoto(ctx(), actor(), id, photo);
              if (servicesOn && v.kind === "service" && dur !== null) await setServiceDuration(ctx(), actor(), id, dur);
              const wantWeighed = v.kind === "product" && w.on;
              if (wantWeighed !== (savedWeight !== undefined) || (wantWeighed && w.plu !== (savedWeight ?? ""))) {
                await setWeighed(ctx(), actor(), id, { weighed: wantWeighed, plu: w.plu });
              }
              const wantSerial = v.kind === "product" && !wantWeighed && sr.on;
              if (serial && (wantSerial !== (savedSerial !== undefined) || (wantSerial && sr.months !== savedSerial))) {
                await setSerialRule(ctx(), actor(), id, { on: wantSerial, warrantyMonths: sr.months });
              }
              if (pickedGroups && pickedGroups.join() !== (savedGroups ?? []).join()) {
                await setItemOptionGroups(ctx(), actor(), id, wantWeighed ? [] : pickedGroups);
              }
            }, t("common.saved"));
            if (ok) onSaved();
          }}>{t("common.save")}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex gap-4">
          <PhotoPicker value={shownPhoto} onChange={setPhoto} />
          <div className="min-w-0 flex-1 space-y-3">
            <Field label={t("common.nameAr")}><Input dir="rtl" autoFocus={i18n.language === "ar"} value={v.name_ar} onChange={(e) => set("name_ar", e.target.value)} /></Field>
            <Field label={t("common.nameFr")}><Input dir="ltr" autoFocus={i18n.language === "fr"} value={v.name_fr} onChange={(e) => set("name_fr", e.target.value)} /></Field>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t("catalog.kind")}>
            <Select value={v.kind} onChange={(e) => set("kind", e.target.value as "service" | "product")}>
              <option value="service">{t("catalog.service")}</option>
              <option value="product">{t("catalog.product")}</option>
            </Select>
          </Field>
          <Field label={v.kind === "product" && w.on ? `${t("common.price")} / ${t("weight.kg")}` : t("common.price")}><MoneyInput value={v.price} onChange={(n) => set("price", n ?? 0)} /></Field>
          <Field label={`${t("common.cost")} (${t("common.optional")})`}><MoneyInput value={v.cost} onChange={(n) => set("cost", n)} /></Field>
        </div>
        {v.kind === "product" && (
          <div data-tour="weighed-field" className="grid grid-cols-2 items-end gap-3">
            <Toggle checked={w.on} onChange={(on) => setWeight({ ...w, on })} label={t("weight.soldByWeight")} />
            {w.on && <Field label={t("weight.plu")} hint={t("weight.pluHint")}><Input dir="ltr" inputMode="numeric" className="num" maxLength={6} value={w.plu} onChange={(e) => setWeight({ ...w, plu: e.target.value.replace(/\D/g, "") })} /></Field>}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("common.category")}>
            <Select value={v.category_id ?? ""} onChange={(e) => set("category_id", e.target.value || null)}>
              <option value="">{t("catalog.noCategory")}</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{i18n.language === "ar" ? c.name_ar : c.name_fr}</option>)}
            </Select>
          </Field>
          {servicesOn && v.kind === "service" ? (
            <Field label={t("catalog.duration")}><MoneyInput value={dur ?? duration ?? 0} onChange={setDur} /></Field>
          ) : (
            <div data-tour="barcode-field">
              <Field
                label={t("catalog.barcode")}
                hint={v.barcode && /^\d+$/.test(v.barcode) && [8, 12, 13].includes(v.barcode.length) && !isValidGs1(v.barcode) ? t("catalog.barcodeCheck") : undefined}
              >
                <div className="flex gap-1.5">
                  <Input
                    dir="ltr"
                    className="num min-w-0 flex-1"
                    placeholder={barcodeOn ? t("catalog.barcodeScanHere") : ""}
                    value={v.barcode}
                    onChange={(e) => set("barcode", e.target.value)}
                    // A scanner ends with Enter: keep it from submitting anything.
                    data-scan
                  />
                  {barcodeOn && !v.barcode && (
                    <Button hotkey="Alt+G" size="sm" className="h-11" title={t("catalog.generateHint")} onClick={async () => set("barcode", await nextInternalBarcode(ctx().db))}>{t("catalog.generate")}</Button>
                  )}
                </div>
              </Field>
            </div>
          )}
        </div>
        {v.kind === "product" && !w.on && (
          <div data-tour="serial-field" className="grid grid-cols-2 items-end gap-3">
            <Toggle checked={sr.on} onChange={(on) => setSerial({ ...sr, on })} label={t("serials.toggle")} />
            {sr.on && <Field label={t("serials.warrantyMonths")} hint={t("serials.warrantyHint")}><MoneyInput value={sr.months} onChange={(n) => setSerial({ ...sr, months: Math.max(0, Math.min(120, n ?? 0)) })} /></Field>}
          </div>
        )}
        {v.kind === "product" && !w.on && (
          <div data-tour="variants-field" className="flex items-center justify-between gap-3 rounded-xl bg-surface px-3 py-2.5">
            <div className="min-w-0">
              <div className="font-semibold">{t("variants.title")}</div>
              <div className="text-xs text-muted">{variantCount ? t("variants.count", { count: variantCount }) : value.id ? t("variants.hint") : t("variants.saveFirst")}</div>
            </div>
            <Button size="sm" disabled={!value.id} onClick={() => value.id && onVariants(value as Item)}>{variantCount ? t("common.edit") : t("variants.add")}</Button>
          </div>
        )}
        {groups.length > 0 && !(v.kind === "product" && w.on) && (
          <div data-tour="item-options">
            <div className="space-y-1">
              <span className="text-sm font-medium text-muted">{t("options.askFor")}</span>
              <div className="flex flex-wrap gap-2">
                {groups.map((g) => {
                  const on = itemGroups.includes(g.id);
                  return (
                    <button key={g.id} type="button" aria-pressed={on} onClick={() => toggleGroup(g.id)}
                      className={cx("flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold", on ? "border-brand-600 bg-brand-50 text-brand-800" : "border-line text-muted hover:bg-surface")}>
                      {on && <Icon name="check" className="size-4" />}{i18n.language === "ar" ? g.name_ar : g.name_fr}
                    </button>
                  );
                })}
              </div>
              <span className="block text-xs text-muted">{t("options.askForHint")}</span>
            </div>
          </div>
        )}
        <Field label={t("common.color")}><ColorPicker value={v.color} onChange={(c) => set("color", c)} /></Field>
        <Toggle checked={v.active} onChange={(b) => set("active", b)} label={t("common.active")} />
      </div>
    </Modal>
  );
}

function CategoryEditor({ value, onClose, onSaved }: { value: Partial<Category>; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [ar, setAr] = useState(value.name_ar ?? "");
  const [fr, setFr] = useState(value.name_fr ?? "");
  const [color, setColor] = useState(value.color ?? COLORS[0]!);
  return (
    <Modal
      title={value.id ? t("common.edit") : t("catalog.newCategory")}
      onClose={onClose}
      footer={
        <>
          {value.id && <Button variant="ghost" className="me-auto text-rose-600" onClick={async () => { if (await attempt(() => deleteCategory(ctx(), actor(), value.id!))) onSaved(); }}>{t("common.delete")}</Button>}
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={!(ar.trim() || fr.trim())} onClick={async () => { if (await attempt(() => saveCategory(ctx(), actor(), { id: value.id, name_ar: ar, name_fr: fr, color }))) onSaved(); }}>{t("common.save")}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t("common.nameAr")}><Input dir="rtl" value={ar} onChange={(e) => setAr(e.target.value)} /></Field>
        <Field label={t("common.nameFr")}><Input dir="ltr" value={fr} onChange={(e) => setFr(e.target.value)} /></Field>
        <Field label={t("common.color")}><ColorPicker value={color} onChange={setColor} /></Field>
      </div>
    </Modal>
  );
}

/** Waits for a scan (or a typed code + Enter). */
function ScanDialog({ onClose, onCode }: { onClose: () => void; onCode: (code: string) => void }) {
  const { t } = useTranslation();
  const [code, setCode] = useState("");
  return (
    <Modal title={t("catalog.scanAdd")} onClose={onClose}>
      <ScanListener onScan={onCode} />
      <div data-tour="scan-box" className="flex flex-col items-center gap-4 py-2 text-center">
        <span className="relative grid size-24 place-items-center overflow-hidden rounded-3xl bg-brand-50 text-brand-700">
          <Icon name="barcode" className="size-12" />
          <span className="absolute inset-x-3 h-0.5 animate-[scanline_1.6s_ease-in-out_infinite] rounded-full bg-rose-500/80 shadow-[0_0_8px_rgba(244,63,94,.8)]" />
        </span>
        <p className="max-w-xs text-muted">{t("catalog.scanHint")}</p>
        <div className="flex w-full max-w-xs gap-2">
          <Input dir="ltr" className="num flex-1" placeholder={t("catalog.typeCode")} value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && code.trim()) { e.preventDefault(); onCode(normalizeBarcode(code)); } }} />
          <Button variant="primary" disabled={!code.trim()} onClick={() => onCode(code)}>{t("common.confirm")}</Button>
        </div>
      </div>
    </Modal>
  );
}
