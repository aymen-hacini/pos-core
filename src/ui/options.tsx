import { useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { isolateNumbers } from "../core/bidi";
import { itemName, type Item } from "../core/catalog";
import { deleteOptionGroup, saveOptionGroup, type OptionGroup, type OptionGroupInput } from "../core/options";
import { attempt, Badge, Button, cx, Field, Input, Modal, MoneyInput, useMoney, Keys } from "./components/kit";
import { Icon } from "./components/icons";
import { play } from "./sound";
import { actor, ctx } from "./store";

/** A chosen option as the cart keeps it. */
export interface PickedOption { id: string; name_ar: string; name_fr: string; price: number }

/** What a group asks for, in words: "Required · pick 1", "Up to 3", "Optional". */
export function ruleText(t: TFunction, g: Pick<OptionGroup, "min_select" | "max_select">): string {
  const { min_select: min, max_select: max } = g;
  if (min > 0 && min === max) return t("options.rule.exactly", { count: min });
  if (min > 0 && max === 0) return t("options.rule.atLeast", { count: min });
  if (min > 0) return t("options.rule.between", { min, max });
  if (max === 0) return t("options.rule.any");
  return t("options.rule.upTo", { count: max });
}

/**
 * Asked when an item with options is added: one section per group. A group
 * that takes one choice works like radio buttons (tapping another swaps it);
 * the others toggle. "Add" stays off until every required group is answered.
 */
export function OptionsDialog({ item, groups, onClose, onPicked }: {
  item: Item;
  groups: OptionGroup[];
  onClose: () => void;
  onPicked: (options: PickedOption[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const toggle = (g: OptionGroup, id: string) => {
    play("tap");
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) { next.delete(id); return next; }
      const inGroup = g.choices.filter((c) => next.has(c.id));
      if (g.max_select === 1) inGroup.forEach((c) => next.delete(c.id));
      else if (g.max_select > 0 && inGroup.length >= g.max_select) return prev;
      next.add(id);
      return next;
    });
  };
  const missing = groups.filter((g) => g.choices.filter((c) => picked.has(c.id)).length < g.min_select);
  const chosen = groups.flatMap((g) => g.choices.filter((c) => picked.has(c.id)));
  const total = item.price + chosen.reduce((s, c) => s + c.price, 0);
  const submit = () => {
    if (missing.length) return;
    onPicked(chosen.map((c) => ({ id: c.id, name_ar: c.name_ar, name_fr: c.name_fr, price: c.price })));
  };
  const choices = groups.flatMap((g) => g.choices.map((c) => ({ g, id: c.id })));
  /** Enter adds the item, wherever the focus is; while a required choice is missing it picks the one in focus. */
  const enter = (e: KeyboardEvent) => {
    const onChoice = (e.target as HTMLElement).closest("[data-choice]");
    if (missing.length ? true : !onChoice && (e.target as HTMLElement).tagName === "BUTTON") return false;
    submit();
  };
  return (
    <Modal
      title={itemName(item, lang)}
      onClose={onClose}
      footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" kbd="↵" disabled={missing.length > 0} onClick={submit}>{t("options.add")} · {money(total)}</Button></>}
    >
      <Keys bindings={[
        { keys: "Enter", inInput: true, run: enter },
        ...choices.slice(0, 9).map((c, i) => ({ keys: String(i + 1), run: () => toggle(c.g, c.id) })),
      ]} />
      <form data-tour="options-dialog" className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {groups.map((g) => {
          const n = g.choices.filter((c) => picked.has(c.id)).length;
          const short = n < g.min_select;
          return (
            <section key={g.id} className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold">{itemName(g, lang)}</h3>
                <Badge tone={short ? "amber" : g.min_select > 0 ? "green" : "slate"}>{ruleText(t, g)}</Badge>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {g.choices.map((c) => {
                  const on = picked.has(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={on}
                      data-choice
                      onClick={() => toggle(g, c.id)}
                      className={cx(
                        "flex min-h-14 flex-col items-start justify-center rounded-xl border px-3 py-2 text-start transition-colors",
                        on ? "border-brand-600 bg-brand-50 ring-2 ring-brand-200" : "border-line bg-white hover:bg-surface",
                      )}
                    >
                      <span className="flex w-full items-center gap-1.5 font-semibold">
                        {on && <Icon name="check" className="size-4 shrink-0 text-brand-700" />}
                        <span className="truncate">{itemName(c, lang)}</span>
                        {choices.findIndex((x) => x.id === c.id) < 9 && <kbd className="ms-auto hidden lg:inline-flex">{choices.findIndex((x) => x.id === c.id) + 1}</kbd>}
                      </span>
                      {c.price > 0 && <span className="num text-xs text-muted">+{money(c.price)}</span>}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** The options under a cart line: "Grand · Fromage · Sans oignon". */
export function optionsLine(options: PickedOption[] | undefined, lang: "ar" | "fr"): string {
  return (options ?? []).map((o) => itemName(o, lang)).join(" · ");
}

/** Catalogue: the list of option groups (sizes, sauces, extras...). */
export function OptionGroupsDialog({ groups, onClose, onChanged }: { groups: OptionGroup[]; onClose: () => void; onChanged: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const [edit, setEdit] = useState<OptionGroup | "new" | null>(null);
  // One modal at a time: the editor takes the list's place and gives it back when closed.
  if (edit) {
    return <OptionGroupEditor value={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onChanged(); }} />;
  }
  return (
      <Modal
        wide
        title={t("options.title")}
        onClose={onClose}
        footer={<><Button onClick={onClose}>{t("common.close")}</Button><Button variant="primary" onClick={() => setEdit("new")}><Icon name="plus" className="size-4" /> {t("options.newGroup")}</Button></>}
      >
        <p className="mb-3 text-sm text-muted">{t("options.intro")}</p>
        {groups.length === 0 && <p className="py-6 text-center text-muted">{t("options.none")}</p>}
        <ul data-tour="option-groups" className="divide-y divide-line">
          {groups.map((g) => (
            <li key={g.id}>
              <button className="flex w-full items-start gap-3 rounded-lg px-2 py-3 text-start hover:bg-surface" onClick={() => setEdit(g)}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-semibold">{itemName(g, lang)} <Badge>{ruleText(t, g)}</Badge></div>
                  <div className="truncate text-sm text-muted">
                    {g.choices.map((c) => itemName(c, lang) + (c.price ? isolateNumbers(` +${money(c.price)}`) : "")).join(" · ")}
                  </div>
                </div>
                <Icon name="edit" className="mt-1 size-4 text-muted" />
              </button>
            </li>
          ))}
        </ul>
      </Modal>
  );
}

const RULES = [
  { key: "one", min: 1, max: 1 },
  { key: "upToOne", min: 0, max: 1 },
  { key: "many", min: 0, max: 0 },
  { key: "custom", min: -1, max: -1 },
] as const;

function OptionGroupEditor({ value, onClose, onSaved }: { value: OptionGroup | null; onClose: () => void; onSaved: () => void }) {
  const { t, i18n } = useTranslation();
  const [v, setV] = useState<OptionGroupInput>(() => ({
    id: value?.id,
    name_ar: value?.name_ar ?? "",
    name_fr: value?.name_fr ?? "",
    min_select: value?.min_select ?? 1,
    max_select: value?.max_select ?? 1,
    choices: value?.choices.map((c) => ({ id: c.id, name_ar: c.name_ar, name_fr: c.name_fr, price: c.price })) ?? [{ name_ar: "", name_fr: "", price: 0 }],
  }));
  const ruleOf = (min: number, max: number) => RULES.find((r) => r.min === min && r.max === max)?.key ?? "custom";
  const [rule, setRule] = useState<(typeof RULES)[number]["key"]>(ruleOf(v.min_select, v.max_select));
  const setChoice = (i: number, patch: Partial<OptionGroupInput["choices"][number]>) =>
    setV({ ...v, choices: v.choices.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const filled = v.choices.some((c) => c.name_ar.trim() || c.name_fr.trim());
  return (
    <Modal
      wide
      title={value ? t("common.edit") : t("options.newGroup")}
      onClose={onClose}
      footer={
        <>
          {value && <Button variant="ghost" className="me-auto text-rose-600" onClick={async () => { if (await attempt(() => deleteOptionGroup(ctx(), actor(), value.id))) onSaved(); }}>{t("common.delete")}</Button>}
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={!(v.name_ar.trim() || v.name_fr.trim()) || !filled} onClick={async () => {
            if (await attempt(() => saveOptionGroup(ctx(), actor(), v), t("common.saved"))) onSaved();
          }}>{t("common.save")}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("common.nameAr")}><Input dir="rtl" autoFocus={i18n.language === "ar"} placeholder="الحجم" value={v.name_ar} onChange={(e) => setV({ ...v, name_ar: e.target.value })} /></Field>
          <Field label={t("common.nameFr")}><Input dir="ltr" autoFocus={i18n.language === "fr"} placeholder="Taille" value={v.name_fr} onChange={(e) => setV({ ...v, name_fr: e.target.value })} /></Field>
        </div>
        <Field label={t("options.ruleLabel")}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {RULES.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => { setRule(r.key); if (r.min >= 0) setV({ ...v, min_select: r.min, max_select: r.max }); }}
                className={cx("rounded-xl border px-3 py-2 text-start text-sm", rule === r.key ? "border-brand-600 bg-brand-50 font-semibold" : "border-line hover:bg-surface")}
              >
                {t(`options.rules.${r.key}`)}
              </button>
            ))}
          </div>
        </Field>
        {rule === "custom" && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("options.min")}><MoneyInput value={v.min_select} onChange={(n) => setV({ ...v, min_select: Math.max(0, n ?? 0) })} /></Field>
            <Field label={t("options.max")} hint={t("options.maxHint")}><MoneyInput value={v.max_select} onChange={(n) => setV({ ...v, max_select: Math.max(0, n ?? 0) })} /></Field>
          </div>
        )}
        <div className="space-y-2">
          <div className="grid grid-cols-[1fr_1fr_7rem_2rem] gap-2 text-sm font-medium text-muted">
            <span>{t("common.nameAr")}</span><span>{t("common.nameFr")}</span><span>{t("options.extraPrice")}</span><span />
          </div>
          {v.choices.map((c, i) => (
            <div key={c.id ?? `new-${i}`} className="grid grid-cols-[1fr_1fr_7rem_2rem] items-center gap-2">
              <Input dir="rtl" value={c.name_ar} onChange={(e) => setChoice(i, { name_ar: e.target.value })} />
              <Input dir="ltr" value={c.name_fr} onChange={(e) => setChoice(i, { name_fr: e.target.value })} />
              <MoneyInput value={c.price} onChange={(n) => setChoice(i, { price: n ?? 0 })} />
              <button type="button" aria-label={t("common.delete")} className="grid size-8 place-items-center rounded-full text-muted hover:bg-line" onClick={() => setV({ ...v, choices: v.choices.filter((_, j) => j !== i) })}>×</button>
            </div>
          ))}
          <Button size="sm" onClick={() => setV({ ...v, choices: [...v.choices, { name_ar: "", name_fr: "", price: 0 }] })}><Icon name="plus" className="size-4" /> {t("options.addChoice")}</Button>
        </div>
      </div>
    </Modal>
  );
}
