import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { itemName, listItems, type Item } from "../../core/catalog";
import { getCustomer } from "../../core/customers";
import { addDays } from "../../modules/expiry";
import {
  cancelPreorder, createPreorder, getPreorder, listPreorders, productionList, setPreorderReady, updatePreorder,
  type Preorder, type PreorderLineInput,
} from "../../modules/preorders";
import { EMPTY, type Cart } from "../carts";
import { attempt, Badge, Button, cx, Field, fmtDateTime, Input, Modal, MoneyInput, Page, today, useLoad, useMoney } from "../components/kit";
import { Icon } from "../components/icons";
import { printPreorderSlip, printProduction } from "../print";
import { fmtDay } from "../serials";
import { useHotkeys } from "../shortcuts";
import { play } from "../sound";
import { actor, ctx, usePos } from "../store";

type Range = "today" | "tomorrow" | "week" | "all";

/** Order book: pre-orders by pick-up day, with what to make for the chosen day. */
export function Preorders() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const [range, setRange] = useState<Range>("week");
  const [q, setQ] = useState("");
  const now = today();
  const bounds = range === "today" ? { from: now, to: now } : range === "tomorrow" ? { from: addDays(now, 1), to: addDays(now, 1) } : range === "week" ? { from: addDays(now, -1), to: addDays(now, 7) } : {};
  const [list, reload] = useLoad(() => listPreorders(ctx(), { ...(q.trim() ? { all: true } : bounds), search: q }), [range, q, now]);
  const [day, setDay] = useState(addDays(now, 1));
  const [production, reloadProduction] = useLoad(() => productionList(ctx(), day), [day]);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  useHotkeys([{ keys: "F2|Alt+N|Insert", run: () => setAdding(true) }]);
  const changed = () => { reload(); reloadProduction(); };

  const groups = useMemo(() => {
    const m = new Map<string, Preorder[]>();
    for (const p of list ?? []) m.set(p.pickup_on, [...(m.get(p.pickup_on) ?? []), p]);
    return [...m.entries()];
  }, [list]);
  const dayTitle = (d: string) => (d === now ? t("preorders.today") : d === addDays(now, 1) ? t("preorders.tomorrow") : fmtDay(d, lang));

  return (
    <Page
      title={t("preorders.title")}
      actions={<>
        <Input className="w-56" placeholder={t("preorders.search")} value={q} onChange={(e) => setQ(e.target.value)} />
        <Button data-tour="preorder-add" variant="primary" kbd="F2" onClick={() => setAdding(true)}><Icon name="plus" className="size-4" /> {t("preorders.new")}</Button>
      </>}
    >
      <div className="grid h-full min-h-0 gap-4 lg:grid-cols-[1fr_320px]">
        <div className="flex min-h-0 flex-col">
          <div className="mb-3 flex gap-1">
            {(["today", "tomorrow", "week", "all"] as Range[]).map((r) => (
              <button key={r} onClick={() => setRange(r)} className={cx("rounded-full px-4 py-1.5 text-sm font-semibold", range === r ? "bg-ink text-white" : "bg-white ring-1 ring-line hover:bg-slate-50")}>{t(`preorders.range.${r}`)}</button>
            ))}
          </div>
          <div data-tour="preorder-list" className="min-h-0 flex-1 space-y-4 overflow-y-auto pb-2">
            {groups.length === 0 && <p className="rounded-[var(--radius-box)] bg-white p-8 text-center text-muted ring-1 ring-line">{t("preorders.empty")}</p>}
            {groups.map(([d, items]) => (
              <section key={d}>
                <h2 className={cx("mb-2 text-sm font-bold", d < now ? "text-rose-700" : "text-muted")}>{dayTitle(d)} · <span className="num">{items.length}</span></h2>
                <div className="grid gap-2 xl:grid-cols-2">
                  {items.map((p) => (
                    <button key={p.id} onClick={() => { play("tap"); setOpen(p.id); }} className={cx("rounded-xl bg-white p-3 text-start shadow-sm ring-1 hover:ring-slate-300", p.status === "ready" ? "ring-emerald-300" : "ring-line")}>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="flex items-baseline gap-2"><span className="num text-lg font-black">{p.pickup_time ?? "—"}</span><span className="num text-sm text-muted">#{p.number}</span></span>
                        <PreorderBadge status={p.status} />
                      </div>
                      <div className="mt-1 font-semibold">{p.customer_name} <span className="num text-sm font-normal text-muted" dir="ltr">{p.customer_phone}</span></div>
                      <div className="text-sm text-muted">{p.lines.map((l) => `${l.qty} × ${itemName(l, lang)}`).join(" · ")}</div>
                      {p.note && <div className="mt-1 text-sm font-semibold text-brand-800">« {p.note} »</div>}
                      <div className="mt-2 flex justify-between text-sm">
                        <span className="text-muted">{p.deposit > 0 ? t("preorders.depositShort", { amount: money(p.deposit) }) : t("preorders.noDeposit")}</span>
                        <span className="num font-bold">{t("preorders.rest")} {money(p.total - p.deposit)}</span>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </div>
        <aside data-tour="production" className="flex min-h-0 flex-col rounded-[var(--radius-box)] bg-white p-4 ring-1 ring-line">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="font-bold">{t("preorders.production.title")}</h2>
            <Button hotkey="Ctrl+P" size="sm" variant="ghost" title={t("common.print")} disabled={!production?.length} onClick={() => void printProduction(day)}><Icon name="print" className="size-4" /></Button>
          </div>
          <Input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          <ul className="mt-3 min-h-0 flex-1 divide-y divide-line overflow-y-auto">
            {(production ?? []).map((r) => (
              <li key={r.item_id} className="flex items-baseline justify-between gap-2 py-2">
                <span className="font-semibold">{itemName(r, lang)}<span className="ms-1.5 text-xs font-normal text-muted">{t("preorders.production.orders", { n: r.orders })}</span></span>
                <span className="num text-xl font-black">× {r.qty}</span>
              </li>
            ))}
            {production?.length === 0 && <li className="py-6 text-center text-sm text-muted">{t("preorders.production.empty")}</li>}
          </ul>
        </aside>
      </div>
      {adding && <PreorderDialog onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); changed(); setOpen(id); void printPreorderSlip(id); }} />}
      {open && <PreorderModal id={open} onClose={() => setOpen(null)} onChanged={changed} />}
    </Page>
  );
}

function PreorderBadge({ status }: { status: Preorder["status"] }) {
  const { t } = useTranslation();
  const tone = status === "ready" ? "green" : status === "open" ? "blue" : status === "picked_up" ? "slate" : "red";
  return <Badge tone={tone}>{t(`preorders.status.${status}`)}</Badge>;
}

interface Line extends PreorderLineInput { item: Item }

/** New order, or edit of an open one (items, pick-up and inscription; the deposit is taken once). */
function PreorderDialog({ edit, onClose, onSaved }: { edit?: Preorder; onClose: () => void; onSaved: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const [items] = useLoad(() => listItems(ctx()), []);
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [pickupOn, setPickupOn] = useState(edit?.pickup_on ?? addDays(today(), 1));
  const [time, setTime] = useState(edit?.pickup_time ?? "");
  const [note, setNote] = useState(edit?.note ?? "");
  const [deposit, setDeposit] = useState<number | null>(null);
  const [method, setMethod] = useState<"cash" | "transfer">("cash");
  const [pick, setPick] = useState("");
  const byId = useMemo(() => new Map((items ?? []).map((i) => [i.id, i])), [items]);
  const [lines, setLines] = useState<Line[] | null>(null);
  const shown: Line[] = lines ?? (edit && items ? edit.lines.flatMap((l) => (byId.get(l.item_id) ? [{ item: byId.get(l.item_id)!, itemId: l.item_id, qty: l.qty, unitPrice: l.unit_price }] : [])) : []);
  const total = shown.reduce((s, l) => s + l.qty * l.unitPrice, 0);
  const matches = pick.trim() ? (items ?? []).filter((i) => `${i.name_ar} ${i.name_fr}`.toLowerCase().includes(pick.trim().toLowerCase())).slice(0, 6) : [];
  const ok = shown.length > 0 && (edit || phone.trim() || name.trim()) && pickupOn;
  const add = (it: Item) => {
    play("add");
    setPick("");
    setLines(shown.some((l) => l.itemId === it.id) ? shown.map((l) => (l.itemId === it.id ? { ...l, qty: l.qty + 1 } : l)) : [...shown, { item: it, itemId: it.id, qty: 1, unitPrice: it.price }]);
  };
  const save = async () => {
    const payload = shown.map(({ itemId, qty, unitPrice }) => ({ itemId, qty, unitPrice }));
    let id = edit?.id ?? "";
    const done = await attempt(async () => {
      if (edit) await updatePreorder(ctx(), actor(), edit.id, { pickupOn, pickupTime: time || null, note, lines: payload });
      else ({ id } = await createPreorder(ctx(), actor(), { customerName: name || phone, customerPhone: phone, pickupOn, pickupTime: time || null, note, lines: payload, deposit: deposit ?? 0, depositMethod: method }));
    }, t("common.saved"));
    if (done) onSaved(id);
  };
  return (
    <Modal wide title={edit ? `${t("preorders.edit")} #${edit.number}` : t("preorders.new")} onClose={onClose}
      footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" disabled={!ok} onClick={save}><Icon name="print" className="size-4" /> {edit ? t("common.save") : t("preorders.createPrint")} · {money(total)}</Button></>}>
      <div data-tour="preorder-form" className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3">
          {!edit && (
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("common.phone")} hint={t("repairs.phoneHint")}><Input autoFocus dir="ltr" inputMode="tel" className="num" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
              <Field label={t("repairs.customer")}><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("preorders.pickupOn")}><Input type="date" min={today()} value={pickupOn} onChange={(e) => setPickupOn(e.target.value)} /></Field>
            <Field label={`${t("preorders.time")} (${t("common.optional")})`}><Input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
          </div>
          <Field label={`${t("preorders.note")} (${t("common.optional")})`}><Input value={note} placeholder={t("preorders.notePlaceholder")} onChange={(e) => setNote(e.target.value)} /></Field>
          {!edit && (
            <div className="grid grid-cols-[1fr_auto] items-end gap-3 rounded-xl bg-surface p-3">
              <Field label={t("repairs.deposit")} hint={t("repairs.depositHint")}><MoneyInput value={deposit} onChange={setDeposit} /></Field>
              <div className="mb-6 flex gap-1 rounded-xl bg-white p-1 ring-1 ring-line">
                {(["cash", "transfer"] as const).map((m) => (
                  <button key={m} type="button" onClick={() => setMethod(m)} className={cx("rounded-lg px-3 py-1.5 text-sm font-semibold", method === m ? "bg-ink text-white" : "text-muted")}>{t(`checkout.${m}`)}</button>
                ))}
              </div>
            </div>
          )}
        </div>
        <div>
          <div className="relative">
            <Input placeholder={t("repairs.addWork")} value={pick} onChange={(e) => setPick(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && matches[0]) { e.preventDefault(); add(matches[0]); } }} />
            {matches.length > 0 && (
              <ul className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-xl bg-white shadow-lg ring-1 ring-line">
                {matches.map((it) => (
                  <li key={it.id}><button className="flex w-full justify-between px-3 py-2 text-start hover:bg-surface" onClick={() => add(it)}><span>{itemName(it, lang)}</span><span className="num text-muted">{money(it.price)}</span></button></li>
                ))}
              </ul>
            )}
          </div>
          <ul className="mt-2 divide-y divide-line rounded-xl ring-1 ring-line">
            {shown.map((l, i) => (
              <li key={l.itemId} className="grid grid-cols-[1fr_4.5rem_7rem_2rem] items-center gap-2 px-3 py-1.5">
                <span className="truncate font-semibold">{itemName(l.item, lang)}</span>
                <Input type="number" min={1} className="num h-9" value={l.qty} onChange={(e) => setLines(shown.map((x, j) => (j === i ? { ...x, qty: Math.max(1, Number(e.target.value) || 1) } : x)))} />
                <MoneyInput value={l.unitPrice} onChange={(n) => setLines(shown.map((x, j) => (j === i ? { ...x, unitPrice: n ?? 0 } : x)))} className="h-9" />
                <button aria-label={t("common.delete")} className="grid size-8 place-items-center rounded-full text-muted hover:bg-line" onClick={() => setLines(shown.filter((_, j) => j !== i))}>×</button>
              </li>
            ))}
            {shown.length === 0 && <li className="px-3 py-4 text-sm text-muted">{t("preorders.noItems")}</li>}
            <li className="flex justify-between px-3 py-2 font-bold"><span>{t("common.total")}</span><span className="num">{money(total)}</span></li>
          </ul>
        </div>
      </div>
    </Modal>
  );
}

function PreorderModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const [p, reload] = useLoad(() => getPreorder(ctx(), id), [id]);
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  if (!p) return null;
  const open = p.status === "open" || p.status === "ready";
  const changed = () => { reload(); onChanged(); };
  const charge = async () => {
    const c = await getCustomer(ctx(), p.customer_id);
    const cart: Cart = {
      ...EMPTY,
      lines: p.lines.map((l) => ({ key: crypto.randomUUID(), itemId: l.item_id, name_ar: l.name_ar, name_fr: l.name_fr, kind: l.kind, listPrice: l.unit_price, unitPrice: l.unit_price, qty: l.qty, discount: 0, staffId: null })),
      customer: c ? { id: c.id, name: c.name, balance: c.balance, credit_limit: c.credit_limit } : null,
      preorder: { id: p.id, number: p.number },
    };
    usePos.setState({ pendingCart: cart });
    usePos.getState().go("checkout");
  };
  if (editing) return <PreorderDialog edit={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); changed(); }} />;
  if (cancelling) return <CancelPreorder deposit={p.deposit} onClose={() => setCancelling(false)} onConfirm={async (reason, giveBack) => {
    if (await attempt(() => cancelPreorder(ctx(), actor(), p.id, { reason, returnDeposit: giveBack }), t("common.saved"))) { setCancelling(false); changed(); }
  }} />;
  return (
    <Modal wide title={`${t("preorders.order")} #${p.number} · ${p.customer_name}`} onClose={onClose}
      footer={<>
        {open && <Button variant="ghost" className="me-auto text-rose-600" onClick={() => setCancelling(true)}>{t("preorders.cancel")}</Button>}
        <Button hotkey="Ctrl+P" onClick={() => void printPreorderSlip(p.id)}><Icon name="print" className="size-4" /> {t("repairs.printSlip")}</Button>
        {open && <Button hotkey="Alt+E" onClick={() => setEditing(true)}><Icon name="edit" className="size-4" /> {t("common.edit")}</Button>}
        {open && <Button hotkey="Alt+R" onClick={async () => { if (await attempt(() => setPreorderReady(ctx(), actor(), p.id, p.status !== "ready"))) { play(p.status === "ready" ? "tap" : "success"); changed(); } }}>{p.status === "ready" ? t("preorders.notReady") : t("preorders.markReady")}</Button>}
        {open && <Button hotkey="F12" data-tour="preorder-charge" variant="primary" onClick={() => void charge()}>{t("repairs.charge")} · {money(p.total - p.deposit)}</Button>}
      </>}>
      <div className="grid gap-5 md:grid-cols-2">
        <div className="grid h-fit grid-cols-2 gap-x-4 gap-y-1 rounded-xl bg-surface p-3 text-sm">
          <span className="text-muted">{t("preorders.pickupOn")}</span><span className="num font-bold">{fmtDay(p.pickup_on, lang)} {p.pickup_time ?? ""}</span>
          <span className="text-muted">{t("common.phone")}</span><span className="num" dir="ltr">{p.customer_phone || "—"}</span>
          {p.note && <><span className="text-muted">{t("preorders.note")}</span><span className="font-semibold">{p.note}</span></>}
          <span className="text-muted">{t("common.status")}</span><span><PreorderBadge status={p.status} />{p.sale_number && <span className="num ms-2 text-muted">{t("repairs.sale")} {p.sale_number}</span>}</span>
          <span className="text-muted">{t("common.date")}</span><span>{fmtDateTime(p.created_at)} · {p.staff_name}</span>
          {p.cancel_reason && <><span className="text-muted">{t("common.reason")}</span><span>{p.cancel_reason}</span></>}
        </div>
        <div>
          <ul className="divide-y divide-line rounded-xl ring-1 ring-line">
            {p.lines.map((l) => (
              <li key={l.id} className="flex justify-between gap-2 px-3 py-2"><span><span className="num font-bold">{l.qty} ×</span> {itemName(l, lang)}</span><span className="num">{money(l.line_total)}</span></li>
            ))}
            <li className="flex justify-between px-3 py-2 font-bold"><span>{t("common.total")}</span><span className="num">{money(p.total)}</span></li>
            {p.deposit > 0 && <li className="flex justify-between px-3 py-2 text-emerald-700"><span>{t("repairs.deposit")}</span><span className="num">−{money(p.deposit)}</span></li>}
            {p.deposit > 0 && <li className="flex justify-between px-3 py-2 text-lg font-bold"><span>{t("preorders.rest")}</span><span className="num">{money(p.total - p.deposit)}</span></li>}
          </ul>
        </div>
      </div>
    </Modal>
  );
}

function CancelPreorder({ deposit, onClose, onConfirm }: { deposit: number; onClose: () => void; onConfirm: (reason: string, giveBack: boolean) => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const [reason, setReason] = useState("");
  const [giveBack, setGiveBack] = useState(true);
  return (
    <Modal title={t("preorders.cancel")} onClose={onClose} footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button data-primary variant="danger" disabled={!reason.trim()} onClick={() => onConfirm(reason, deposit > 0 && giveBack)}>{t("common.confirm")}</Button></>}>
      <div className="space-y-3">
        <Field label={t("common.reason")}><Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {deposit > 0 && (
          <label className="flex items-center gap-3">
            <input type="checkbox" className="size-5 accent-brand-600" checked={giveBack} onChange={(e) => setGiveBack(e.target.checked)} />
            <span>{t("repairs.giveBack", { amount: money(deposit) })}</span>
          </label>
        )}
        {deposit > 0 && !giveBack && <p className="text-sm text-muted">{t("preorders.keepDeposit")}</p>}
      </div>
    </Modal>
  );
}
