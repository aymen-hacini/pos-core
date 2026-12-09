import { useState } from "react";
import { useTranslation } from "react-i18next";
import { deleteCategory, deleteItem, itemName, listCategories, listItems, saveCategory, saveItem, type Category, type Item } from "../../core/catalog";
import { getServiceDuration, setServiceDuration, SERVICES_KEY } from "../../modules/services";
import { attempt, Badge, Button, cx, Field, Input, Modal, MoneyInput, Page, Select, Table, Toggle, useLoad, useMoney } from "../components/kit";
import { Icon } from "../components/icons";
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
  const shown = (items ?? []).filter((i) => cat === "all" || (cat === "none" ? !i.category_id : i.category_id === cat));

  return (
    <Page
      title={t("catalog.title")}
      actions={
        <>
          <Input className="w-56" placeholder={t("common.search")} value={q} onChange={(e) => setQ(e.target.value)} />
          <Button onClick={() => setEditCat({})}><Icon name="plus" className="size-4" /> {t("catalog.newCategory")}</Button>
          <Button data-tour="item-add" variant="primary" onClick={() => setEditItem({ category_id: cat !== "all" && cat !== "none" ? cat : null, kind: "service", price: 0 })}><Icon name="plus" className="size-4" /> {t("catalog.newItem")}</Button>
        </>
      }
    >
      <div className="flex gap-5">
        <aside data-tour="categories" className="w-56 shrink-0 space-y-1">
          <CatButton active={cat === "all"} onClick={() => setCat("all")} label={t("common.all")} />
          {cats?.map((c) => (
            <div key={c.id} className="group flex items-center gap-1">
              <CatButton active={cat === c.id} onClick={() => setCat(c.id)} label={lang === "ar" ? c.name_ar : c.name_fr} color={c.color} />
              <button className="invisible rounded px-1 text-muted group-hover:visible" onClick={() => setEditCat(c)}><Icon name="edit" className="size-4" /></button>
            </div>
          ))}
          <CatButton active={cat === "none"} onClick={() => setCat("none")} label={t("catalog.noCategory")} />
        </aside>
        <div className="min-w-0 flex-1">
          <Table tour="items-table" head={[t("common.name"), t("catalog.kind"), t("common.category"), t("common.price"), t("common.status")]}>
            {shown.map((i) => (
              <tr key={i.id} className="cursor-pointer hover:bg-surface" onClick={() => setEditItem(i)}>
                <td className="px-3 py-2 font-semibold"><span className="me-2 inline-block size-3 rounded-full" style={{ background: i.color }} />{itemName(i, lang)}</td>
                <td className="px-3 py-2">{t(`catalog.${i.kind}`)}</td>
                <td className="px-3 py-2">{(() => { const c = cats?.find((x) => x.id === i.category_id); return c ? (lang === "ar" ? c.name_ar : c.name_fr) : "—"; })()}</td>
                <td className="num px-3 py-2">{money(i.price)}</td>
                <td className="px-3 py-2">{i.active ? <Badge tone="green">{t("common.active")}</Badge> : <Badge>{t("common.inactive")}</Badge>}</td>
              </tr>
            ))}
          </Table>
        </div>
      </div>
      {editItem && <ItemEditor value={editItem} categories={cats ?? []} onClose={() => setEditItem(null)} onSaved={() => { setEditItem(null); reloadItems(); }} />}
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

function ItemEditor({ value, categories, onClose, onSaved }: { value: Partial<Item>; categories: Category[]; onClose: () => void; onSaved: () => void }) {
  const { t, i18n } = useTranslation();
  const servicesOn = usePos((s) => s.modules.has(SERVICES_KEY));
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
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV({ ...v, [k]: val });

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
              const id = await saveItem(ctx(), actor(), { ...v, id: value.id, barcode: v.barcode || null });
              if (servicesOn && v.kind === "service" && dur !== null) await setServiceDuration(ctx(), actor(), id, dur);
            }, t("common.saved"));
            if (ok) onSaved();
          }}>{t("common.save")}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("common.nameAr")}><Input dir="rtl" autoFocus={i18n.language === "ar"} value={v.name_ar} onChange={(e) => set("name_ar", e.target.value)} /></Field>
          <Field label={t("common.nameFr")}><Input dir="ltr" autoFocus={i18n.language === "fr"} value={v.name_fr} onChange={(e) => set("name_fr", e.target.value)} /></Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t("catalog.kind")}>
            <Select value={v.kind} onChange={(e) => set("kind", e.target.value as "service" | "product")}>
              <option value="service">{t("catalog.service")}</option>
              <option value="product">{t("catalog.product")}</option>
            </Select>
          </Field>
          <Field label={t("common.price")}><MoneyInput value={v.price} onChange={(n) => set("price", n ?? 0)} /></Field>
          <Field label={`${t("common.cost")} (${t("common.optional")})`}><MoneyInput value={v.cost} onChange={(n) => set("cost", n)} /></Field>
        </div>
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
            <Field label={t("catalog.barcode")}><Input value={v.barcode} onChange={(e) => set("barcode", e.target.value)} /></Field>
          )}
        </div>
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
