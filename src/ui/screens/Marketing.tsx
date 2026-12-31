import { useMemo, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { itemName, listCategories, listItems, type Item } from "../../core/catalog";
import { formatDzd } from "../../core/money";
import { LOYALTY_KEY, loyaltyConfig, setLoyaltyConfig, type LoyaltyConfig } from "../../modules/loyalty";
import {
  deletePromotion, deleteSlide, listPromotions, listSlides, promotionStats, savePromotion, saveSlide, setPromotionActive, type PromoInput, type Slide,
} from "../../modules/promotions";
import { campaignTargets, fillMessage, markSent, type Audience } from "../../modules/promotions/campaigns";
import { isLive, type Promo, type PromoKind, type PromoRule, type Target } from "../../modules/promotions/engine";
import { promoIdeas, resolveIdea } from "../../modules/promotions/ideas";
import { attempt, Badge, Button, Card, cx, daysAgo, Field, Input, Modal, MoneyInput, Page, Table, today, Toggle, useLoad, useMoney } from "../components/kit";
import { Icon } from "../components/icons";
import { openWhatsApp } from "../external";
import { openDisplay } from "../display";
import { refreshDisplayFeed } from "../App";
import { play } from "../sound";
import { actor, ctx, usePos } from "../store";

type Tab = "offers" | "campaigns" | "loyalty" | "display";

/** Offers, campaigns, loyalty settings and the customer screen, in one place. */
export function Marketing() {
  const { t } = useTranslation();
  const loyaltyOn = usePos((s) => s.modules.has(LOYALTY_KEY));
  const [tab, setTab] = useState<Tab>("offers");
  const tabs: Tab[] = ["offers", "campaigns", ...(loyaltyOn ? ["loyalty" as const] : []), "display"];
  return (
    <Page title={t("nav.marketing")} actions={
      <div data-tour="marketing-tabs" className="flex rounded-full bg-white p-0.5 ring-1 ring-line">
        {tabs.map((k) => <button key={k} onClick={() => setTab(k)} className={cx("rounded-full px-3.5 py-1.5 text-sm font-semibold", tab === k ? "bg-ink text-white" : "text-muted")}>{t(`promos.tabs.${k}`)}</button>)}
      </div>
    }>
      {tab === "offers" && <Offers />}
      {tab === "campaigns" && <Campaigns />}
      {tab === "loyalty" && <LoyaltySettings />}
      {tab === "display" && <DisplaySettings />}
    </Page>
  );
}

// ---- Offers ---------------------------------------------------------------------------

const KINDS: PromoKind[] = ["percent", "amount", "bxgy", "bundle", "coupon", "birthday"];

function useNames() {
  const { i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  return (p: { name_fr: string; name_ar: string }) => (lang === "ar" ? p.name_ar || p.name_fr : p.name_fr || p.name_ar);
}

function Offers() {
  const { t } = useTranslation();
  const money = useMoney();
  const name = useNames();
  const type = usePos((s) => s.shop!.business_type);
  const [promos, reload] = useLoad(() => listPromotions(ctx().db, { all: true }), []);
  const [stats] = useLoad(() => promotionStats(ctx().db, daysAgo(29), today()), [promos]);
  const [items] = useLoad(() => listItems(ctx()), []);
  const [cats] = useLoad(() => listCategories(ctx()), []);
  const [edit, setEdit] = useState<PromoInput | null>(null);
  const done = () => { setEdit(null); reload(); void refreshDisplayFeed(); };
  const ideas = promoIdeas(type);

  return (
    <div className="space-y-5">
      <Card tour="promo-ideas" title={t("promos.ideas")}>
        <p className="mb-3 text-sm text-muted">{t("promos.ideasHint")}</p>
        <div className="flex flex-wrap gap-2">
          {ideas.map((i) => (
            <button key={i.id} onClick={() => { play("tap"); setEdit({ name_fr: i.name_fr, name_ar: i.name_ar, kind: i.kind, code: i.code ?? null, rule: resolveIdea(i, items ?? [], cats ?? []) }); }}
              className="flex items-center gap-2 rounded-full bg-brand-50 px-3.5 py-2 text-sm font-semibold text-brand-800 ring-1 ring-brand-200 hover:bg-brand-100">
              <Icon name="plus" className="size-4" />{name(i)}
            </button>
          ))}
        </div>
      </Card>
      <Card title={t("promos.title")} actions={<Button size="sm" variant="primary" onClick={() => setEdit({ name_fr: "", name_ar: "", kind: "percent", rule: { value: 10 } })}><Icon name="plus" className="size-4" /> {t("promos.new")}</Button>}>
        <Table tour="promo-list" head={[t("common.name"), t("promos.kindLabel"), t("promos.when"), t("promos.used30"), t("common.status"), ""]} empty={t("promos.empty")}>
          {(promos ?? []).map((p) => {
            const st = stats?.find((s) => s.promo_id === p.id);
            const live = isLive(p, new Date());
            return (
              <tr key={p.id} className="cursor-pointer hover:bg-surface" onClick={() => setEdit({ ...p, active: !!p.active })}>
                <td className="px-3 py-2 font-semibold">{name(p)}{p.code && <span className="num ms-2 rounded bg-surface px-1.5 text-xs" dir="ltr">{p.code}</span>}</td>
                <td className="px-3 py-2 text-sm">{t(`promos.kind.${p.kind}`)}</td>
                <td className="px-3 py-2 text-sm text-muted">{whenText(p, t)}</td>
                <td className="num px-3 py-2 text-sm">{st ? `${st.uses} · −${money(st.amount)}` : "—"}</td>
                <td className="px-3 py-2">{!p.active ? <Badge>{t("promos.off")}</Badge> : live ? <Badge tone="green">{t("promos.live")}</Badge> : <Badge tone="amber">{t("promos.waiting")}</Badge>}</td>
                <td className="px-3 py-2 text-end" onClick={(e) => e.stopPropagation()}>
                  <Toggle label="" checked={!!p.active} onChange={async (b) => { if (await attempt(() => setPromotionActive(ctx(), actor(), p.id, b))) { reload(); void refreshDisplayFeed(); } }} />
                </td>
              </tr>
            );
          })}
        </Table>
      </Card>
      {edit && <PromoEditor value={edit} items={items ?? []} cats={cats ?? []} onClose={() => setEdit(null)} onSaved={done} />}
    </div>
  );
}

const DAYS = [6, 0, 1, 2, 3, 4, 5]; // Saturday first, as on Algerian calendars

function whenText(p: Pick<Promo, "rule" | "starts_on" | "ends_on">, t: TFunction): string {
  const parts: string[] = [];
  if (p.rule.days?.length && p.rule.days.length < 7) parts.push(DAYS.filter((d) => p.rule.days!.includes(d)).map((d) => t(`promos.days.${d}`)).join(", "));
  if (p.rule.from && p.rule.to) parts.push(`${p.rule.from}–${p.rule.to}`);
  if (p.starts_on || p.ends_on) parts.push(`${p.starts_on ?? "…"} → ${p.ends_on ?? "…"}`);
  return parts.join(" · ") || t("promos.always");
}

function PromoEditor({ value, items, cats, onClose, onSaved }: { value: PromoInput; items: Item[]; cats: { id: string; name_fr: string; name_ar: string }[]; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [p, setP] = useState<PromoInput>({ active: true, ...value });
  const r = p.rule;
  const setR = (patch: Partial<PromoRule>) => setP({ ...p, rule: { ...p.rule, ...patch } });
  const num = (k: keyof PromoRule, label: string, hint?: string) => (
    <Field label={label} hint={hint}><MoneyInput value={(r[k] as number | undefined) ?? null} onChange={(n) => setR({ [k]: n ?? undefined })} /></Field>
  );
  const valueLabel = p.kind === "amount" ? t("promos.amountOff") : p.kind === "coupon" && !r.percent ? t("promos.amountOffTicket") : t("promos.percentOff");
  return (
    <Modal wide title={value.id ? t("common.edit") : t("promos.new")} onClose={onClose} footer={<>
      {value.id && <Button variant="ghost" className="me-auto text-rose-600" onClick={async () => { if (await attempt(() => deletePromotion(ctx(), actor(), value.id!))) onSaved(); }}>{t("common.delete")}</Button>}
      <Button onClick={onClose}>{t("common.cancel")}</Button>
      <Button variant="primary" onClick={async () => { if (await attempt(() => savePromotion(ctx(), actor(), p), t("common.saved"))) { play("success"); onSaved(); } }}>{t("common.save")}</Button>
    </>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("common.nameFr")}><Input dir="ltr" value={p.name_fr} onChange={(e) => setP({ ...p, name_fr: e.target.value })} /></Field>
          <Field label={t("common.nameAr")}><Input dir="rtl" value={p.name_ar} onChange={(e) => setP({ ...p, name_ar: e.target.value })} /></Field>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {KINDS.map((k) => (
            <button key={k} onClick={() => setP({ ...p, kind: k })} className={cx("rounded-xl px-3 py-2 text-start text-sm", p.kind === k ? "bg-brand-50 font-bold text-brand-800 ring-2 ring-brand-600" : "bg-white ring-1 ring-line")}>
              {t(`promos.kind.${k}`)}<span className="block text-xs font-normal text-muted">{t(`promos.kindHint.${k}`)}</span>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 gap-3">
          {(p.kind === "percent" || p.kind === "amount" || p.kind === "coupon" || p.kind === "birthday") && num("value", valueLabel)}
          {(p.kind === "percent" || p.kind === "amount") && num("minQty", t("promos.minQty"), t("promos.minQtyHint"))}
          {p.kind === "bxgy" && <>{num("buy", t("promos.buy"))}{num("get", t("promos.get"))}{num("getPercent", t("promos.getPercent"), t("promos.getPercentHint"))}</>}
          {p.kind === "bundle" && num("price", t("promos.bundlePrice"))}
          {p.kind === "coupon" && <>
            <Field label={t("promos.couponCode")}><Input dir="ltr" className="uppercase" value={p.code ?? ""} onChange={(e) => setP({ ...p, code: e.target.value.toUpperCase() })} /></Field>
            {num("minTotal", t("promos.minTotal"))}
            <div className="col-span-3 flex gap-6">
              <Toggle checked={!!r.percent} onChange={(b) => setR({ percent: b })} label={t("promos.inPercent")} />
              <Field label={t("promos.maxUses")}><MoneyInput value={p.max_uses ?? null} onChange={(n) => setP({ ...p, max_uses: n || null })} /></Field>
            </div>
          </>}
        </div>

        {(p.kind === "percent" || p.kind === "amount" || p.kind === "bxgy") && (
          <Field label={t("promos.target")} hint={t("promos.targetHint")}><TargetPicker value={{ items: r.items ?? [], categories: r.categories ?? [] }} items={items} cats={cats} onChange={(v) => setR(v)} /></Field>
        )}
        {p.kind === "bundle" && (
          <div className="space-y-2">
            <div className="text-sm font-semibold">{t("promos.groups")}</div>
            {(r.groups ?? []).map((g, i) => (
              <div key={i} className="flex items-start gap-2 rounded-xl p-2 ring-1 ring-line">
                <span className="mt-2 grid size-6 shrink-0 place-items-center rounded-full bg-ink text-xs font-bold text-white">{i + 1}</span>
                <div className="flex-1"><TargetPicker value={g} items={items} cats={cats} onChange={(v) => setR({ groups: (r.groups ?? []).map((x, j) => (j === i ? v : x)) })} /></div>
                <button className="mt-2 text-rose-700" onClick={() => setR({ groups: (r.groups ?? []).filter((_, j) => j !== i) })}>×</button>
              </div>
            ))}
            {(r.groups?.length ?? 0) < 5 && <Button size="sm" onClick={() => setR({ groups: [...(r.groups ?? []), { items: [], categories: [] }] })}><Icon name="plus" className="size-4" /> {t("promos.addGroup")}</Button>}
          </div>
        )}

        {p.kind !== "birthday" && (
          <div className="rounded-xl bg-surface p-3">
            <div className="mb-2 text-sm font-semibold">{t("promos.when")}</div>
            <div className="mb-3 flex flex-wrap gap-1">
              {DAYS.map((d) => {
                const on = !r.days?.length || r.days.includes(d);
                return <button key={d} onClick={() => { const cur = r.days?.length ? r.days : DAYS; const next = on ? cur.filter((x) => x !== d) : [...cur, d]; setR({ days: next.length === 7 ? undefined : next }); }}
                  className={cx("rounded-full px-3 py-1 text-sm font-semibold", on ? "bg-ink text-white" : "bg-white text-muted ring-1 ring-line")}>{t(`promos.days.${d}`)}</button>;
              })}
            </div>
            <div className="grid grid-cols-4 gap-3">
              <Field label={t("promos.from")}><Input type="time" value={r.from ?? ""} onChange={(e) => setR({ from: e.target.value || undefined })} /></Field>
              <Field label={t("promos.to")}><Input type="time" value={r.to ?? ""} onChange={(e) => setR({ to: e.target.value || undefined })} /></Field>
              <Field label={t("promos.startsOn")}><Input type="date" value={p.starts_on ?? ""} onChange={(e) => setP({ ...p, starts_on: e.target.value || null })} /></Field>
              <Field label={t("promos.endsOn")}><Input type="date" value={p.ends_on ?? ""} onChange={(e) => setP({ ...p, ends_on: e.target.value || null })} /></Field>
            </div>
          </div>
        )}
        {p.kind === "birthday" && <p className="rounded-xl bg-surface p-3 text-sm text-muted">{t("promos.birthdayHint")}</p>}
        <Toggle checked={p.active !== false} onChange={(b) => setP({ ...p, active: b })} label={t("common.active")} />
      </div>
    </Modal>
  );
}

/** Categories as chips, products by search: an empty choice means "everything". */
function TargetPicker({ value, items, cats, onChange }: { value: Target; items: Item[]; cats: { id: string; name_fr: string; name_ar: string }[]; onChange: (v: Target) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const name = useNames();
  const [q, setQ] = useState("");
  const found = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? items.filter((i) => !value.items.includes(i.id) && (i.name_fr.toLowerCase().includes(s) || i.name_ar.includes(s) || i.barcode === s)).slice(0, 6) : [];
  }, [q, items, value.items]);
  const toggleCat = (id: string) => onChange({ ...value, categories: value.categories.includes(id) ? value.categories.filter((x) => x !== id) : [...value.categories, id] });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1">
        {cats.map((c) => <button key={c.id} onClick={() => toggleCat(c.id)} className={cx("rounded-full px-3 py-1 text-sm", value.categories.includes(c.id) ? "bg-brand-600 font-semibold text-white" : "bg-white ring-1 ring-line")}>{name(c)}</button>)}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {value.items.map((id) => {
          const it = items.find((i) => i.id === id);
          return <span key={id} className="flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-sm font-semibold text-amber-900">{it ? itemName(it, lang) : "?"}<button onClick={() => onChange({ ...value, items: value.items.filter((x) => x !== id) })}>×</button></span>;
        })}
        <div className="relative">
          <Input className="h-8 w-52 text-sm" placeholder={t("promos.addProduct")} value={q} onChange={(e) => setQ(e.target.value)} />
          {found.length > 0 && (
            <ul className="absolute z-10 mt-1 w-64 overflow-hidden rounded-xl bg-white shadow-lg ring-1 ring-line">
              {found.map((i) => <li key={i.id}><button className="w-full px-3 py-1.5 text-start text-sm hover:bg-surface" onClick={() => { onChange({ ...value, items: [...value.items, i.id] }); setQ(""); }}>{itemName(i, lang)}</button></li>)}
            </ul>
          )}
        </div>
        {!value.items.length && !value.categories.length && <span className="text-xs text-muted">{t("promos.everything")}</span>}
      </div>
    </div>
  );
}

// ---- Campaigns ---------------------------------------------------------------------------

const AUDIENCES: Audience[] = ["loyal", "inactive", "birthday", "points", "debt", "all"];

function Campaigns() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const shop = usePos((s) => s.shop!);
  const loyaltyOn = usePos((s) => s.modules.has(LOYALTY_KEY));
  const [audience, setAudience] = useState<Audience>("loyal");
  const [cfg] = useLoad(() => (loyaltyOn ? loyaltyConfig(ctx().db) : Promise.resolve(null)), [loyaltyOn]);
  const campaign = `${audience}-${today().slice(0, 7)}`;
  const [targets, reload] = useLoad(() => campaignTargets(ctx(), audience, campaign, { minPoints: cfg?.redeemPoints }), [audience, cfg, campaign]);
  const [text, setText] = useState<Partial<Record<Audience, string>>>({});
  const message = text[audience] ?? t(`campaigns.templates.${audience}`, { shop: shop.name });
  const money = (n: number) => formatDzd(n, "latin", t("receipt.currency"));
  const send = async (c: NonNullable<typeof targets>[number]) => {
    await openWhatsApp(c.phone, fillMessage(message, { name: c.name, points: c.points, balance: money(c.balance), shop: shop.name }));
    await attempt(() => markSent(ctx(), actor(), campaign, c.customer_id));
    reload();
  };
  const copy = async () => {
    await navigator.clipboard.writeText((targets ?? []).map((c) => c.phone).join("\n"));
    usePos.getState().toast("ok", t("campaigns.copied", { n: targets?.length ?? 0 }));
  };
  const sent = (targets ?? []).filter((c) => c.sent).length;
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_1.3fr]">
      <Card tour="campaign-setup" title={t("campaigns.title")}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            {AUDIENCES.filter((a) => a !== "points" || loyaltyOn).map((a) => (
              <button key={a} onClick={() => setAudience(a)} className={cx("rounded-xl p-3 text-start", audience === a ? "bg-brand-50 ring-2 ring-brand-600" : "bg-white ring-1 ring-line")}>
                <span className="block font-bold">{t(`campaigns.audience.${a}`)}</span>
                <span className="block text-xs text-muted">{t(`campaigns.audienceHint.${a}`)}</span>
              </button>
            ))}
          </div>
          <Field label={t("campaigns.message")} hint={t("campaigns.placeholders")}>
            <textarea dir={lang === "ar" ? "rtl" : "ltr"} rows={6} className="w-full rounded-xl bg-white p-3 text-sm ring-1 ring-line focus:ring-2 focus:ring-brand-500" value={message} onChange={(e) => setText({ ...text, [audience]: e.target.value })} />
          </Field>
          <p className="text-xs text-muted">{t("campaigns.how")}</p>
        </div>
      </Card>
      <Card title={`${t("campaigns.recipients")} (${targets?.length ?? 0})`} actions={<>
        <span className="text-sm text-muted">{t("campaigns.sentCount", { n: sent })}</span>
        <Button size="sm" disabled={!targets?.length} onClick={() => void copy()}>{t("campaigns.copy")}</Button>
      </>}>
        <Table tour="campaign-list" head={[t("common.name"), t("common.phone"), audience === "debt" ? t("customers.balance") : t("campaigns.visits"), ""]} empty={t("campaigns.empty")}>
          {(targets ?? []).map((c) => (
            <tr key={c.customer_id} className={c.sent ? "opacity-50" : undefined}>
              <td className="px-3 py-2 font-semibold">{c.name}{c.points > 0 && loyaltyOn && <span className="ms-2 text-xs text-amber-700">★ {c.points}</span>}</td>
              <td className="num px-3 py-2" dir="ltr">{c.phone}</td>
              <td className="num px-3 py-2 text-sm">{audience === "debt" ? money(c.balance) : `${c.visits}${c.last_visit ? ` · ${c.last_visit}` : ""}`}</td>
              <td className="px-3 py-2 text-end">
                <Button size="sm" variant={c.sent ? "ghost" : "primary"} onClick={() => void send(c)}><Icon name="whatsapp" className="size-4" /> {c.sent ? t("campaigns.again") : t("campaigns.send")}</Button>
              </td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}

// ---- Loyalty ---------------------------------------------------------------------------

function LoyaltySettings() {
  const { t } = useTranslation();
  const money = useMoney();
  const [saved, reload] = useLoad(() => loyaltyConfig(ctx().db), []);
  const [v, setV] = useState<LoyaltyConfig | null>(null);
  const c = v ?? saved;
  if (!c) return null;
  const set = (patch: Partial<LoyaltyConfig>) => setV({ ...c, ...patch });
  const n = (k: keyof LoyaltyConfig, label: string) => <Field label={label}><MoneyInput value={c[k] as number} onChange={(x) => set({ [k]: x ?? 0 })} /></Field>;
  const example = c.mode === "amount" ? t("loyalty.exampleAmount", { per: money(c.perDinars), points: c.redeemPoints, value: money(c.redeemValue), spend: money(c.perDinars * c.redeemPoints) })
    : t("loyalty.exampleVisit", { visits: Math.ceil(c.redeemPoints / Math.max(1, c.perVisit)), min: money(c.minTicket), value: money(c.redeemValue) });
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card tour="loyalty-settings" title={t("loyalty.title")} actions={<Button size="sm" variant="primary" disabled={!v} onClick={async () => { if (await attempt(() => setLoyaltyConfig(ctx(), actor(), c), t("common.saved"))) { reload(); setV(null); } }}>{t("common.save")}</Button>}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            {(["amount", "visit"] as const).map((m) => (
              <button key={m} onClick={() => set({ mode: m })} className={cx("rounded-xl p-3 text-start", c.mode === m ? "bg-brand-50 ring-2 ring-brand-600" : "bg-white ring-1 ring-line")}>
                <span className="block font-bold">{t(`loyalty.mode.${m}`)}</span><span className="block text-xs text-muted">{t(`loyalty.modeHint.${m}`)}</span>
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            {c.mode === "amount" ? n("perDinars", t("loyalty.perDinars")) : <>{n("perVisit", t("loyalty.perVisit"))}{n("minTicket", t("loyalty.minTicket"))}</>}
          </div>
          <div className="grid grid-cols-2 gap-3">{n("redeemPoints", t("loyalty.redeemPoints"))}{n("redeemValue", t("loyalty.redeemValue"))}</div>
        </div>
      </Card>
      <Card title={t("loyalty.howTitle")}>
        <p className="rounded-xl bg-amber-50 p-4 text-amber-900">★ {example}</p>
        <ul className="mt-4 list-disc space-y-1.5 ps-5 text-sm text-muted">
          <li>{t("loyalty.how1")}</li><li>{t("loyalty.how2")}</li><li>{t("loyalty.how3")}</li>
        </ul>
      </Card>
    </div>
  );
}

// ---- Customer screen ---------------------------------------------------------------------

/** Pictures for the customer screen: shrunk to 1280 px wide so the database stays light. */
async function fileToSlide(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error("invalid_photo")); i.src = url; });
    const w = Math.min(1280, img.naturalWidth);
    const h = Math.round((img.naturalHeight * w) / img.naturalWidth);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    c.getContext("2d")!.drawImage(img, 0, 0, w, h);
    for (const q of [0.8, 0.65, 0.5]) {
      const d = c.toDataURL("image/jpeg", q);
      if (d.length <= 650_000) return d;
    }
    throw new Error("invalid_photo");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function DisplaySettings() {
  const { t } = useTranslation();
  const [slides, reload] = useLoad(() => listSlides(ctx().db, { all: true }), []);
  const [edit, setEdit] = useState<Partial<Slide> | null>(null);
  const done = () => { setEdit(null); reload(); void refreshDisplayFeed(); };
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_1.6fr]">
      <Card tour="display-open" title={t("display.title")}>
        <p className="mb-4 text-sm text-muted">{t("display.hint")}</p>
        <Button variant="primary" size="lg" onClick={async () => {
          const second = await openDisplay().catch(() => false);
          void refreshDisplayFeed();
          usePos.getState().toast("ok", second ? t("display.openedSecond") : t("display.openedWindow"));
        }}><Icon name="display" className="size-5" /> {t("display.open")}</Button>
        <ul className="mt-4 list-disc space-y-1 ps-5 text-sm text-muted"><li>{t("display.shows1")}</li><li>{t("display.shows2")}</li><li>{t("display.shows3")}</li></ul>
      </Card>
      <Card title={t("display.slides")} actions={<Button size="sm" variant="primary" onClick={() => setEdit({ text_fr: "", text_ar: "", image: null })}><Icon name="plus" className="size-4" /> {t("display.addSlide")}</Button>}>
        {!slides?.length && <p className="py-6 text-center text-muted">{t("display.noSlides")}</p>}
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
          {(slides ?? []).map((s) => (
            <button key={s.id} onClick={() => setEdit(s)} className={cx("relative aspect-video overflow-hidden rounded-xl bg-ink text-start text-white ring-1 ring-line", !s.active && "opacity-40")}>
              {s.image && <img src={s.image} alt="" className="absolute inset-0 size-full object-cover" />}
              <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 p-2 text-sm font-semibold">{s.text_fr || s.text_ar}</span>
            </button>
          ))}
        </div>
      </Card>
      {edit && <SlideEditor value={edit} onClose={() => setEdit(null)} onSaved={done} />}
    </div>
  );
}

function SlideEditor({ value, onClose, onSaved }: { value: Partial<Slide>; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [v, setV] = useState({ image: value.image ?? null, text_fr: value.text_fr ?? "", text_ar: value.text_ar ?? "", active: value.active !== 0 });
  return (
    <Modal title={t("display.slide")} onClose={onClose} footer={<>
      {value.id && <Button variant="ghost" className="me-auto text-rose-600" onClick={async () => { if (await attempt(() => deleteSlide(ctx(), actor(), value.id!))) onSaved(); }}>{t("common.delete")}</Button>}
      <Button onClick={onClose}>{t("common.cancel")}</Button>
      <Button variant="primary" onClick={async () => { if (await attempt(() => saveSlide(ctx(), actor(), { id: value.id, ...v }), t("common.saved"))) onSaved(); }}>{t("common.save")}</Button>
    </>}>
      <div className="space-y-3">
        <label className="relative flex aspect-video cursor-pointer items-center justify-center overflow-hidden rounded-xl bg-surface text-muted ring-1 ring-line">
          {v.image ? <img src={v.image} alt="" className="absolute inset-0 size-full object-cover" /> : <span className="flex items-center gap-2"><Icon name="photo" className="size-5" />{t("display.pickImage")}</span>}
          <input type="file" accept="image/*" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) await attempt(async () => setV({ ...v, image: await fileToSlide(f) })); }} />
        </label>
        {v.image && <Button size="sm" variant="ghost" onClick={() => setV({ ...v, image: null })}>{t("display.removeImage")}</Button>}
        <Field label={t("display.textFr")}><textarea dir="ltr" rows={2} className="w-full rounded-xl bg-white p-2 ring-1 ring-line" value={v.text_fr} onChange={(e) => setV({ ...v, text_fr: e.target.value })} /></Field>
        <Field label={t("display.textAr")}><textarea dir="rtl" rows={2} className="w-full rounded-xl bg-white p-2 ring-1 ring-line" value={v.text_ar} onChange={(e) => setV({ ...v, text_ar: e.target.value })} /></Field>
        <Toggle checked={v.active} onChange={(b) => setV({ ...v, active: b })} label={t("common.active")} />
      </div>
    </Modal>
  );
}
