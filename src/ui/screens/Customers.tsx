import { useState } from "react";
import { useTranslation } from "react-i18next";
import { getCustomer, ledger, listCustomers, recordAdjustment, recordRepayment, saveCustomer, totalDebt, type Customer } from "../../core/customers";
import { attempt, Badge, Button, cx, Field, fmtDateTime, Input, Modal, MoneyInput, Page, Stat, Table, Toggle, useLoad, useMoney, rowProps } from "../components/kit";
import { Icon } from "../components/icons";
import { printStatement } from "../print";
import { adjustPoints, getProfile, LOYALTY_KEY, pointsBalance, pointsHistory, pointsMap, saveProfile } from "../../modules/loyalty";
import { openWhatsApp } from "../external";
import { kridiText } from "../whatsapp";
import { ExportButtons, exportSubtitle } from "../export";
import { actor, ctx, useCan, usePos } from "../store";

export function Customers() {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const canManage = useCan("customer.manage");
  const [q, setQ] = useState("");
  const [debtOnly, setDebtOnly] = useState(false);
  const [limit, setLimit] = useState(500);
  const [list, reload] = useLoad(() => listCustomers(ctx(), { search: q, withDebtOnly: debtOnly, limit }), [q, debtOnly, limit]);
  const [debt] = useLoad(() => totalDebt(ctx(), q), [list]);
  const loyaltyOn = usePos((s) => s.modules.has(LOYALTY_KEY));
  const [points] = useLoad(() => (loyaltyOn ? pointsMap(ctx().db) : Promise.resolve(new Map<string, number>())), [list, loyaltyOn]);
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Partial<Customer> | null>(null);

  return (
    <Page
      title={t("customers.title")}
      actions={
        <>
          <Input data-search className="w-56" placeholder={t("common.search")} value={q} onChange={(e) => setQ(e.target.value)} />
          <ExportButtons disabled={!list} base={t("customers.title")} build={async () => {
            const all = await listCustomers(ctx(), { search: q, withDebtOnly: debtOnly, limit: 1_000_000 });
            return {
            title: t("customers.title"), dir: i18n.language === "ar" ? "rtl" : "ltr", subtitle: exportSubtitle(debtOnly ? t("customers.withDebt") : undefined),
            tables: [{
              title: t("customers.title"), head: [t("common.name"), t("common.phone"), t("customers.creditLimit"), t("customers.balance")], kinds: ["text", "text", "money", "money"],
              rows: all.map((c) => [c.name, c.phone, c.credit_limit, c.balance]),
              total: ["", "", null, all.reduce((s, c) => s + Math.max(0, c.balance), 0)],
            }],
            };
          }} />
          <span data-tour="debt-filter"><Toggle checked={debtOnly} onChange={setDebtOnly} label={t("customers.withDebt")} /></span>
          <Button hotkey="Alt+N|Insert" data-tour="customer-add" variant="primary" disabled={!canManage} onClick={() => setEditing({})}><Icon name="plus" className="size-4" /> {t("customers.new")}</Button>
        </>
      }
    >
      {debtOnly && <div className="mb-4 max-w-xs"><Stat label={t("reports.creditOutstanding")} value={money(debt ?? 0)} /></div>}
      <Table head={[t("common.name"), t("common.phone"), ...(loyaltyOn ? [t("loyalty.balance")] : []), t("customers.creditLimit"), t("customers.balance")]} empty={t("customers.noCustomers")} tour="customers-table">
        {list?.map((c) => (
          <tr key={c.id} {...rowProps(() => setOpen(c.id))}>
            <td className="px-3 py-2 font-semibold">{c.name}</td>
            <td className="num px-3 py-2">{c.phone}</td>
            {loyaltyOn && <td className="num px-3 py-2 font-semibold text-amber-700">{points?.get(c.id) ? `★ ${points.get(c.id)}` : "—"}</td>}
            <td className="num px-3 py-2">{c.credit_limit === null ? "—" : money(c.credit_limit)}</td>
            <td className={cx("num px-3 py-2 text-end font-bold", c.balance > 0 && "text-rose-700")}>{money(c.balance)}</td>
          </tr>
        ))}
      </Table>
      {list?.length === limit && <Button className="mt-3" onClick={() => setLimit(limit + 500)}>{t("common.showMore")}</Button>}
      {open && <CustomerModal id={open} onClose={() => { setOpen(null); reload(); }} onEdit={(c) => setEditing(c)} />}
      {editing && <CustomerEditor value={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </Page>
  );
}

function CustomerEditor({ value, onClose, onSaved }: { value: Partial<Customer>; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(value.name ?? "");
  const [phone, setPhone] = useState(value.phone ?? "");
  const [limit, setLimit] = useState<number | null>(value.credit_limit ?? null);
  const [notes, setNotes] = useState(value.notes ?? "");
  const loyaltyOn = usePos((s) => s.modules.has(LOYALTY_KEY));
  const [profile, setProfile] = useState<{ birthday: string; marketingOk: boolean } | null>(null);
  useLoad(async () => {
    const p = value.id && loyaltyOn ? await getProfile(ctx().db, value.id) : { birthday: null, marketing_ok: 1 };
    const b = p.birthday ? p.birthday.slice(-5).split("-").reverse().join("/") : "";
    setProfile({ birthday: b, marketingOk: !!p.marketing_ok });
  }, [value.id, loyaltyOn]);
  const birthday = (): string | null => {
    const m = profile?.birthday.trim().match(/^(\d{1,2})[/.-](\d{1,2})$/);
    return m ? `${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}` : profile?.birthday.trim() ? "x" : null;
  };
  return (
    <Modal
      title={value.id ? t("common.edit") : t("customers.new")}
      onClose={onClose}
      footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" disabled={!name.trim()} onClick={async () => {
        if (await attempt(async () => {
          const id = await saveCustomer(ctx(), actor(), { id: value.id, name, phone, credit_limit: limit, notes });
          if (loyaltyOn && profile) await saveProfile(ctx(), id, { birthday: birthday(), marketingOk: profile.marketingOk });
        }, t("common.saved"))) onSaved();
      }}>{t("common.save")}</Button></>}
    >
      <div className="space-y-3">
        <Field label={t("common.name")}><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={t("common.phone")}><Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Field label={t("customers.creditLimit")} hint={t("customers.noLimit")}><MoneyInput value={limit} onChange={setLimit} /></Field>
        <Field label={t("common.note")}><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        {loyaltyOn && profile && <>
          <Field label={t("loyalty.birthday")} hint={t("loyalty.birthdayHint")}><Input dir="ltr" className="w-32" placeholder="25/03" value={profile.birthday} onChange={(e) => setProfile({ ...profile, birthday: e.target.value })} /></Field>
          <Toggle checked={profile.marketingOk} onChange={(b) => setProfile({ ...profile, marketingOk: b })} label={t("loyalty.marketingOk")} />
        </>}
      </div>
    </Modal>
  );
}

function CustomerModal({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit: (c: Customer) => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const shift = usePos((s) => s.shift);
  const canRepay = useCan("customer.repayment");
  const canAdjust = useCan("customer.adjust");
  const canManage = useCan("customer.manage");
  const [c, reloadC] = useLoad(() => getCustomer(ctx(), id), [id]);
  const [entries, reloadE] = useLoad(() => ledger(ctx(), id), [id]);
  const [mode, setMode] = useState<"repay" | "adjust" | "points" | null>(null);
  const { i18n } = useTranslation();
  const loyaltyOn = usePos((s) => s.modules.has(LOYALTY_KEY));
  const canPoints = useCan("loyalty.manage");
  const [pts, reloadP] = useLoad(async () => (loyaltyOn ? { balance: await pointsBalance(ctx().db, id), history: await pointsHistory(ctx().db, id) } : null), [id, loyaltyOn]);
  if (!c) return null;
  const reload = () => { reloadC(); reloadE(); reloadP(); };

  return (
    <Modal
      wide
      title={c.name}
      onClose={onClose}
      footer={
        <>
          {canManage && <Button hotkey="Alt+E" onClick={() => { onClose(); onEdit(c); }}>{t("common.edit")}</Button>}
          <Button hotkey="Ctrl+P" onClick={() => printStatement(c.id)}><Icon name="print" className="size-4" /> {t("customers.statement")}</Button>
          {c.balance > 0 && c.phone && <Button hotkey="Alt+W" onClick={() => void openWhatsApp(c.phone, kridiText(c, i18n.language as "ar" | "fr"))}><Icon name="whatsapp" className="size-4" /> {t("whatsapp.remind")}</Button>}
          {loyaltyOn && canPoints && <Button hotkey="Alt+L" onClick={() => setMode("points")}><Icon name="star" className="size-4" /> {t("loyalty.adjust")}</Button>}
          {canAdjust && <Button hotkey="Alt+A" onClick={() => setMode("adjust")}>{t("customers.recordAdjustment")}</Button>}
          {canRepay && <Button hotkey="Alt+R" variant="primary" disabled={!shift} onClick={() => setMode("repay")}>{t("customers.recordRepayment")}</Button>}
        </>
      }
    >
      <div className={cx("mb-4 grid gap-3", pts ? "md:grid-cols-4" : "md:grid-cols-3")}>
        <Stat label={t("customers.balance")} value={money(c.balance)} tone={c.balance > 0 ? "bad" : "good"} />
        <Stat label={t("customers.creditLimit")} value={c.credit_limit === null ? "—" : money(c.credit_limit)} />
        <Stat label={t("common.phone")} value={c.phone || "—"} />
        {pts && <Stat label={t("loyalty.balance")} value={`★ ${pts.balance}`} />}
      </div>
      <Table head={[t("common.date"), "", t("sales.number"), t("common.note"), t("common.amount"), t("customers.balance")]}>
        {entries?.slice().reverse().map((e) => (
          <tr key={e.id}>
            <td className="num px-3 py-2">{fmtDateTime(e.created_at)}</td>
            <td className="px-3 py-2"><Badge tone={e.kind === "repayment" ? "green" : e.kind === "credit_sale" ? "red" : "slate"}>{t(`customers.kinds.${e.kind}`)}</Badge></td>
            <td className="num px-3 py-2">{e.sale_number ?? "—"}</td>
            <td className="px-3 py-2">{e.note}{e.staff_name ? ` · ${e.staff_name}` : ""}</td>
            <td className={cx("num px-3 py-2 font-semibold", e.amount < 0 ? "text-emerald-700" : "text-rose-700")}>{money(e.amount)}</td>
            <td className="num px-3 py-2 text-end">{money(e.running_balance)}</td>
          </tr>
        ))}
      </Table>
      {pts && pts.history.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-semibold">{t("loyalty.history")} ({pts.history.length})</summary>
          <Table head={[t("common.date"), "", t("sales.number"), t("common.note"), t("loyalty.balance")]}>
            {pts.history.map((e) => (
              <tr key={e.id}>
                <td className="num px-3 py-2">{fmtDateTime(e.created_at)}</td>
                <td className="px-3 py-2"><Badge tone={e.points > 0 ? "green" : "slate"}>{t(`loyalty.kinds.${e.kind}`)}</Badge></td>
                <td className="num px-3 py-2">{e.sale_number ?? "—"}</td>
                <td className="px-3 py-2">{e.note}</td>
                <td className={cx("num px-3 py-2 text-end font-semibold", e.points > 0 ? "text-emerald-700" : "text-rose-700")}>{e.points > 0 ? `+${e.points}` : e.points}</td>
              </tr>
            ))}
          </Table>
        </details>
      )}
      {mode === "points" && <PointsDialog customerId={c.id} onClose={() => setMode(null)} onDone={() => { setMode(null); reload(); }} />}
      {mode && mode !== "points" && <LedgerDialog mode={mode} customerId={c.id} balance={c.balance} onClose={() => setMode(null)} onDone={() => { setMode(null); reload(); }} />}
    </Modal>
  );
}

function LedgerDialog({ mode, customerId, balance, onClose, onDone }: { mode: "repay" | "adjust"; customerId: string; balance: number; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState<number | null>(mode === "repay" && balance > 0 ? balance : null);
  const [method, setMethod] = useState<"cash" | "transfer">("cash");
  const [note, setNote] = useState("");
  const valid = amount !== null && amount !== 0 && (mode === "repay" ? amount > 0 : note.trim());
  return (
    <Modal
      title={mode === "repay" ? t("customers.recordRepayment") : t("customers.recordAdjustment")}
      onClose={onClose}
      footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" disabled={!valid} onClick={async () => {
        const ok = await attempt(() => mode === "repay"
          ? recordRepayment(ctx(), actor(), { customerId, amount: amount!, method, note })
          : recordAdjustment(ctx(), actor(), { customerId, amount: amount!, note }), t("common.saved"));
        if (ok) onDone();
      }}>{t("common.save")}</Button></>}
    >
      <div className="space-y-3">
        <Field label={t("common.amount")} hint={mode === "adjust" ? t("customers.adjustmentHint") : undefined}><MoneyInput autoFocus value={amount} onChange={setAmount} className="h-12 text-xl" /></Field>
        {mode === "repay" && (
          <div className="flex gap-2">
            {(["cash", "transfer"] as const).map((m) => (
              <button key={m} onClick={() => setMethod(m)} className={cx("rounded-lg border-2 px-3 py-2 font-semibold", method === m ? "border-brand-600 bg-brand-50" : "border-line")}>{t(`checkout.${m}`)}</button>
            ))}
          </div>
        )}
        <Field label={mode === "adjust" ? t("common.reason") : t("common.note")}><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function PointsDialog({ customerId, onClose, onDone }: { customerId: string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [points, setPoints] = useState<number | null>(null);
  const [note, setNote] = useState("");
  return (
    <Modal title={t("loyalty.adjust")} onClose={onClose} footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" disabled={!points || !note.trim()} onClick={async () => {
      if (await attempt(() => adjustPoints(ctx(), actor(), { customerId, points: points!, note }), t("common.saved"))) onDone();
    }}>{t("common.save")}</Button></>}>
      <div className="space-y-3">
        <Field label={t("loyalty.balance")} hint={t("loyalty.adjustHint")}><MoneyInput autoFocus value={points} onChange={setPoints} className="h-12 text-xl" /></Field>
        <Field label={t("loyalty.reason")}><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
