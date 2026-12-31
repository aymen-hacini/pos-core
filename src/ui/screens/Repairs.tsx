import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { itemName, listItems, type Item } from "../../core/catalog";
import { getCustomer } from "../../core/customers";
import { listStaff } from "../../core/staff";
import {
  addRepairNote, cancelRepair, createRepair, getRepair, listRepairs, OPEN_STATUSES, setRepairLines, setRepairStatus, updateRepair,
  type RepairDetail, type RepairStatus, type RepairTicket,
} from "../../modules/repairs";
import { EMPTY, type Cart } from "../carts";
import { attempt, Badge, Button, cx, Field, fmtDateTime, Input, Modal, MoneyInput, Page, Select, today, useLoad, useMoney } from "../components/kit";
import { Icon } from "../components/icons";
import { printRepairSlip } from "../print";
import { play } from "../sound";
import { actor, ctx, usePos } from "../store";

const TONES: Record<RepairStatus, string> = {
  received: "bg-slate-100 text-slate-700", diagnosing: "bg-sky-100 text-sky-800", waiting_parts: "bg-amber-100 text-amber-800",
  in_progress: "bg-violet-100 text-violet-800", ready: "bg-emerald-100 text-emerald-800", delivered: "bg-ink text-white", cancelled: "bg-rose-100 text-rose-800",
};

export function StatusPill({ status }: { status: RepairStatus }) {
  const { t } = useTranslation();
  return <span className={cx("inline-block rounded-full px-2 py-0.5 text-xs font-semibold", TONES[status])}>{t(`repairs.status.${status}`)}</span>;
}

function fmtDay(day: string) {
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y}`;
}

/**
 * Repair board: one column per stage, a card per device. A new ticket prints
 * the claim slip; a ready device is charged at the checkout with its lines.
 */
export function Repairs() {
  const { t } = useTranslation();
  const money = useMoney();
  const [q, setQ] = useState("");
  const [showClosed, setShowClosed] = useState(false);
  const [list, reload] = useLoad(() => listRepairs(ctx(), { open: !showClosed && !q.trim(), search: q }), [q, showClosed]);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const tickets = list ?? [];
  const late = (r: RepairTicket) => r.promised_on !== null && r.promised_on < today() && OPEN_STATUSES.includes(r.status);

  return (
    <Page
      title={t("repairs.title")}
      actions={<>
        <Input data-search className="w-64" placeholder={t("repairs.search")} value={q} onChange={(e) => setQ(e.target.value)} />
        <Button hotkey="Alt+H" onClick={() => setShowClosed((v) => !v)}>{showClosed ? t("repairs.board") : t("repairs.history")}</Button>
        <Button data-tour="repair-add" variant="primary" hotkey="Alt+N|Insert|F2" onClick={() => setAdding(true)}><Icon name="plus" className="size-4" /> {t("repairs.new")}</Button>
      </>}
    >
      {showClosed || q.trim() ? (
        <div className="overflow-hidden rounded-[var(--radius-box)] bg-white ring-1 ring-line">
          {tickets.length === 0 && <p className="p-8 text-center text-muted">{t("repairs.empty")}</p>}
          <ul className="divide-y divide-line">
            {tickets.map((r) => (
              <li key={r.id}>
                <button className="flex w-full items-center gap-4 px-4 py-3 text-start hover:bg-surface" onClick={() => setOpen(r.id)}>
                  <span className="num w-12 text-lg font-bold">#{r.number}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{r.device}</span>
                    <span className="block truncate text-sm text-muted">{r.customer_name} · {r.customer_phone} · {fmtDateTime(r.created_at)}</span>
                  </span>
                  <StatusPill status={r.status} />
                  <span className="num w-28 text-end font-semibold">{r.total ? money(r.total) : "—"}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div data-tour="repair-board" className="grid h-full min-h-0 grid-flow-col auto-cols-[minmax(220px,1fr)] gap-3 overflow-x-auto pb-2">
          {OPEN_STATUSES.map((s) => {
            const col = tickets.filter((r) => r.status === s);
            return (
              <section key={s} className="flex min-h-0 flex-col rounded-[var(--radius-box)] bg-surface/70 p-2">
                <header className="flex items-center justify-between px-2 pt-1 pb-2">
                  <StatusPill status={s} />
                  <span className="num text-sm text-muted">{col.length}</span>
                </header>
                <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
                  {col.map((r) => (
                    <button key={r.id} onClick={() => { play("tap"); setOpen(r.id); }} className="block w-full rounded-xl bg-white p-3 text-start shadow-sm ring-1 ring-line hover:ring-slate-300">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="num font-bold">#{r.number}</span>
                        {r.promised_on && <span className={cx("num text-xs", late(r) ? "font-bold text-rose-600" : "text-muted")}>{fmtDay(r.promised_on)}</span>}
                      </div>
                      <div className="mt-1 font-semibold leading-snug">{r.device}</div>
                      <div className="line-clamp-2 text-sm text-muted">{r.problem}</div>
                      <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted">
                        <span className="truncate">{r.customer_name}</span>
                        {r.technician_name && <span className="shrink-0 rounded-full bg-surface px-2 py-0.5">{r.technician_name}</span>}
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
      {adding && <NewRepairDialog onClose={() => setAdding(false)} onCreated={(id) => { setAdding(false); reload(); setOpen(id); void printRepairSlip(id); }} />}
      {open && <RepairModal id={open} onClose={() => setOpen(null)} onChanged={reload} />}
    </Page>
  );
}

function NewRepairDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  const [staff] = useLoad(() => listStaff(ctx()), []);
  const [v, setV] = useState({ name: "", phone: "", device: "", serial: "", problem: "", accessories: "", estimate: null as number | null, deposit: null as number | null, method: "cash" as "cash" | "transfer", tech: "", promised: "" });
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV({ ...v, [k]: val });
  const ok = (v.name.trim() || v.phone.trim()) && v.device.trim() && v.problem.trim();
  const save = async () => {
    let id = "";
    if (await attempt(async () => {
      ({ id } = await createRepair(ctx(), actor(), {
        customerName: v.name || v.phone, customerPhone: v.phone, device: v.device, serial: v.serial, problem: v.problem, accessories: v.accessories,
        estimate: v.estimate, deposit: v.deposit ?? 0, depositMethod: v.method, technicianId: v.tech || null, promisedOn: v.promised || null,
      }));
    }, t("common.saved"))) onCreated(id);
  };
  return (
    <Modal wide title={t("repairs.new")} onClose={onClose} footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" disabled={!ok} onClick={save}><Icon name="print" className="size-4" /> {t("repairs.createPrint")}</Button></>}>
      <div data-tour="repair-form" className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("common.phone")} hint={t("repairs.phoneHint")}><Input autoFocus dir="ltr" inputMode="tel" className="num" value={v.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
          <Field label={t("repairs.customer")}><Input value={v.name} onChange={(e) => set("name", e.target.value)} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("repairs.device")}><Input placeholder={t("repairs.devicePlaceholder")} value={v.device} onChange={(e) => set("device", e.target.value)} /></Field>
          <Field label={t("repairs.serial")}><Input dir="ltr" className="num" value={v.serial} onChange={(e) => set("serial", e.target.value)} data-scan /></Field>
        </div>
        <Field label={t("repairs.problem")}><textarea rows={2} className="w-full rounded-[var(--radius-ctl)] border border-line px-3 py-2 outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-100" value={v.problem} onChange={(e) => set("problem", e.target.value)} /></Field>
        <Field label={t("repairs.accessories")}><Input placeholder={t("repairs.accessoriesPlaceholder")} value={v.accessories} onChange={(e) => set("accessories", e.target.value)} /></Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t("repairs.estimate")}><MoneyInput value={v.estimate} onChange={(n) => set("estimate", n)} /></Field>
          <Field label={t("repairs.promised")}><Input type="date" value={v.promised} onChange={(e) => set("promised", e.target.value)} /></Field>
          <Field label={t("repairs.technician")}>
            <Select value={v.tech} onChange={(e) => set("tech", e.target.value)}>
              <option value="">—</option>
              {staff?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
        </div>
        <div className="grid grid-cols-[1fr_auto] items-end gap-3 rounded-xl bg-surface p-3">
          <Field label={t("repairs.deposit")} hint={t("repairs.depositHint")}><MoneyInput value={v.deposit} onChange={(n) => set("deposit", n)} /></Field>
          <div className="mb-6 flex gap-1 rounded-xl bg-white p-1 ring-1 ring-line">
            {(["cash", "transfer"] as const).map((m) => (
              <button key={m} type="button" onClick={() => set("method", m)} className={cx("rounded-lg px-3 py-1.5 text-sm font-semibold", v.method === m ? "bg-ink text-white" : "text-muted")}>{t(`checkout.${m}`)}</button>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** One ticket: details, stage, work and parts, history, and the actions (print, charge, cancel). */
function RepairModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const [r, reload] = useLoad(() => getRepair(ctx(), id), [id]);
  const [items] = useLoad(() => listItems(ctx()), []);
  const [staff] = useLoad(() => listStaff(ctx()), []);
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<{ itemId: string; qty: number; price: number }[] | null>(null);
  const [pick, setPick] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const byId = useMemo(() => new Map((items ?? []).map((i) => [i.id, i])), [items]);
  if (!r) return null;
  const closed = r.status === "delivered" || r.status === "cancelled";
  const shown = lines ?? r.lines.map((l) => ({ itemId: l.item_id, qty: l.qty, price: l.price }));
  const total = shown.reduce((s, l) => s + l.qty * l.price, 0);
  const changed = () => { reload(); onChanged(); };
  const matches = pick.trim() ? (items ?? []).filter((i) => `${i.name_ar} ${i.name_fr}`.toLowerCase().includes(pick.trim().toLowerCase())).slice(0, 6) : [];

  const charge = async (detail: RepairDetail) => {
    if (lines && !(await attempt(() => setRepairLines(ctx(), actor(), detail.id, lines)))) return;
    if (shown.some((l) => !byId.has(l.itemId))) return usePos.getState().toast("error", t("errors.item_unavailable"));
    const c = await getCustomer(ctx(), detail.customer_id);
    const cartLines = shown.map((l) => {
      const it = byId.get(l.itemId)!;
      return { key: crypto.randomUUID(), itemId: l.itemId, name_ar: it.name_ar, name_fr: it.name_fr, kind: it.kind, listPrice: it.price, unitPrice: l.price, qty: l.qty, discount: 0, staffId: it.kind === "service" ? detail.technician_id : null };
    });
    const cart: Cart = { ...EMPTY, lines: cartLines, customer: c ? { id: c.id, name: c.name, balance: c.balance, credit_limit: c.credit_limit } : null, repair: { id: detail.id, number: detail.number } };
    usePos.setState({ pendingCart: cart });
    usePos.getState().go("checkout");
  };

  return (
    <>
      <Modal
        wide
        title={`${t("repairs.ticket")} #${r.number} · ${r.device}`}
        onClose={onClose}
        footer={<>
          {!closed && <Button variant="ghost" className="me-auto text-rose-600" onClick={() => setCancelling(true)}>{t("repairs.cancel")}</Button>}
          <Button hotkey="Ctrl+P" onClick={() => void printRepairSlip(r.id)}><Icon name="print" className="size-4" /> {t("repairs.printSlip")}</Button>
          {lines && !closed && <Button onClick={async () => { if (await attempt(() => setRepairLines(ctx(), actor(), r.id, lines), t("common.saved"))) { setLines(null); changed(); } }}>{t("common.save")}</Button>}
          {!closed && <Button hotkey="F12" data-tour="repair-charge" variant="primary" disabled={shown.length === 0} onClick={() => void charge(r)}>{t("repairs.charge")} · {money(total)}</Button>}
        </>}
      >
        <div className="grid gap-5 md:grid-cols-[1.2fr_1fr]">
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-xl bg-surface p-3 text-sm">
              <span className="text-muted">{t("repairs.customer")}</span><span className="font-semibold">{r.customer_name}</span>
              <span className="text-muted">{t("common.phone")}</span><span className="num" dir="ltr">{r.customer_phone || "—"}</span>
              {r.serial && <><span className="text-muted">{t("repairs.serial")}</span><span className="num" dir="ltr">{r.serial}</span></>}
              <span className="text-muted">{t("repairs.problem")}</span><span>{r.problem}</span>
              {r.accessories && <><span className="text-muted">{t("repairs.accessories")}</span><span>{r.accessories}</span></>}
              {r.estimate !== null && <><span className="text-muted">{t("repairs.estimate")}</span><span className="num">{money(r.estimate)}</span></>}
              {r.deposit > 0 && <><span className="text-muted">{t("repairs.deposit")}</span><span className="num font-semibold text-emerald-700">{money(r.deposit)}</span></>}
              {r.sale_number && <><span className="text-muted">{t("repairs.sale")}</span><span className="num">{r.sale_number}</span></>}
            </div>
            {!closed && (
              <div className="grid grid-cols-2 gap-3">
                <Field label={t("repairs.technician")}>
                  <Select value={r.technician_id ?? ""} onChange={async (e) => { if (await attempt(() => updateRepair(ctx(), actor(), r.id, { technicianId: e.target.value || null }))) changed(); }}>
                    <option value="">—</option>
                    {staff?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </Select>
                </Field>
                <Field label={t("repairs.promised")}>
                  <Input type="date" value={r.promised_on ?? ""} onChange={async (e) => { if (await attempt(() => updateRepair(ctx(), actor(), r.id, { promisedOn: e.target.value || null }))) changed(); }} />
                </Field>
              </div>
            )}
            <div>
              <div className="mb-1.5 text-sm font-medium text-muted">{t("repairs.stage")}</div>
              {closed ? <StatusPill status={r.status} /> : (
                <div data-tour="repair-stages" className="flex flex-wrap gap-1.5">
                  {OPEN_STATUSES.map((s) => (
                    <button key={s} onClick={async () => { if (s !== r.status && await attempt(() => setRepairStatus(ctx(), actor(), r.id, s))) { play(s === "ready" ? "success" : "tap"); changed(); } }}
                      className={cx("rounded-full px-3 py-1.5 text-sm font-semibold ring-1 transition-colors", s === r.status ? cx(TONES[s], "ring-transparent") : "text-muted ring-line hover:bg-surface")}>
                      {t(`repairs.status.${s}`)}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div data-tour="repair-lines">
              <div className="mb-1.5 text-sm font-medium text-muted">{t("repairs.work")}</div>
              <ul className="divide-y divide-line rounded-xl ring-1 ring-line">
                {shown.map((l, i) => {
                  const it = byId.get(l.itemId);
                  return (
                    <li key={i} className="grid grid-cols-[1fr_4rem_7rem_2rem] items-center gap-2 px-3 py-1.5">
                      <span className="truncate font-semibold">{it ? itemName(it, lang) : "…"}</span>
                      {closed ? <span className="num text-center">×{l.qty}</span> : <Input type="number" min={1} className="num h-9" value={l.qty} onChange={(e) => setLines(shown.map((x, j) => (j === i ? { ...x, qty: Math.max(1, Number(e.target.value) || 1) } : x)))} />}
                      {closed ? <span className="num text-end">{money(l.price)}</span> : <MoneyInput value={l.price} onChange={(n) => setLines(shown.map((x, j) => (j === i ? { ...x, price: n ?? 0 } : x)))} className="h-9" />}
                      {!closed && <button aria-label={t("common.delete")} className="grid size-8 place-items-center rounded-full text-muted hover:bg-line" onClick={() => setLines(shown.filter((_, j) => j !== i))}>×</button>}
                    </li>
                  );
                })}
                {shown.length === 0 && <li className="px-3 py-3 text-sm text-muted">{t("repairs.noWork")}</li>}
                <li className="flex justify-between px-3 py-2 font-bold"><span>{t("common.total")}</span><span className="num">{money(total)}</span></li>
              </ul>
              {!closed && (
                <div className="relative mt-2">
                  <Input placeholder={t("repairs.addWork")} value={pick} onChange={(e) => setPick(e.target.value)} onKeyDown={(e) => { const it = matches[0]; if (e.key === "Enter" && it) { e.preventDefault(); setLines([...shown, { itemId: it.id, qty: 1, price: it.price }]); setPick(""); play("add"); } }} />
                  {matches.length > 0 && (
                    <ul className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-xl bg-white shadow-lg ring-1 ring-line">
                      {matches.map((it: Item) => (
                        <li key={it.id}>
                          <button className="flex w-full justify-between px-3 py-2 text-start hover:bg-surface" onClick={() => { setLines([...shown, { itemId: it.id, qty: 1, price: it.price }]); setPick(""); play("add"); }}>
                            <span>{itemName(it, lang)}</span><span className="num text-muted">{money(it.price)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </div>
          <div className="space-y-3">
            <div className="text-sm font-medium text-muted">{t("repairs.historyTitle")}</div>
            <ol className="space-y-2 border-s-2 border-line ps-4">
              {r.events.map((e) => (
                <li key={e.id} className="relative">
                  <span className="absolute -start-[1.4rem] top-1.5 size-2.5 rounded-full bg-brand-600 ring-4 ring-white" />
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    {e.status && <StatusPill status={e.status} />}
                    <span className="num text-xs text-muted">{fmtDateTime(e.created_at)}</span>
                    {e.staff_name && <span className="text-xs text-muted">· {e.staff_name}</span>}
                  </div>
                  {e.note && <p className="mt-0.5 text-sm">{e.note}</p>}
                </li>
              ))}
            </ol>
            <form className="flex gap-2" onSubmit={async (ev) => { ev.preventDefault(); if (note.trim() && await attempt(() => addRepairNote(ctx(), actor(), r.id, note))) { setNote(""); changed(); } }}>
              <Input placeholder={t("repairs.notePlaceholder")} value={note} onChange={(e) => setNote(e.target.value)} />
              <Button type="submit" disabled={!note.trim()}>{t("common.add")}</Button>
            </form>
            {r.deposit > 0 && !closed && <Badge tone="green">{t("repairs.depositOnAccount", { amount: money(r.deposit) })}</Badge>}
          </div>
        </div>
      </Modal>
      {cancelling && (
        <CancelDialog deposit={r.deposit} onClose={() => setCancelling(false)} onConfirm={async (reason, giveBack) => {
          if (await attempt(() => cancelRepair(ctx(), actor(), r.id, { reason, returnDeposit: giveBack }))) { setCancelling(false); changed(); }
        }} />
      )}
    </>
  );
}

function CancelDialog({ deposit, onClose, onConfirm }: { deposit: number; onClose: () => void; onConfirm: (reason: string, giveBack: boolean) => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const [reason, setReason] = useState("");
  const [giveBack, setGiveBack] = useState(true);
  return (
    <Modal title={t("repairs.cancel")} onClose={onClose} footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="danger" disabled={!reason.trim()} onClick={() => onConfirm(reason, deposit > 0 && giveBack)}>{t("common.confirm")}</Button></>}>
      <div className="space-y-3">
        <Field label={t("common.reason")}><Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {deposit > 0 && (
          <label className="flex items-center gap-3">
            <input type="checkbox" className="size-5 accent-brand-600" checked={giveBack} onChange={(e) => setGiveBack(e.target.checked)} />
            <span>{t("repairs.giveBack", { amount: money(deposit) })}</span>
          </label>
        )}
      </div>
    </Modal>
  );
}
