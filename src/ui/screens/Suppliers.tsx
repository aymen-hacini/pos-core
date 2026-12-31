import { EXPIRY_KEY } from "../../modules/expiry";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ExportButtons, exportSubtitle } from "../export";
import { findItemByBarcode, itemName, listItems, type Item } from "../../core/catalog";
import {
  addDays, deleteSupplier, listSuppliers, paySupplier, receivePurchase, saveSupplier, supplierDebts, supplierLedger, type Supplier, type UnpaidDelivery,
} from "../../modules/suppliers";
import { attempt, Badge, Button, Card, cx, Field, fmtDateTime, Input, Modal, MoneyInput, Page, Select, Stat, Table, today, useLoad, useMoney, rowProps } from "../components/kit";
import { openWhatsApp } from "../external";
import { fmtDay } from "../serials";
import { closeSupplierOrder, listSupplierOrders } from "../../modules/inventory/reorder";
import { Icon } from "../components/icons";
import { ScanListener } from "../scanner";
import { play } from "../sound";
import { actor, ctx, useCan, usePos } from "../store";

type Method = "cash" | "transfer" | "cheque";

/** Who the shop buys from, what was delivered, and what is still owed. */
export function Suppliers() {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const canManage = useCan("suppliers.manage");
  const [q, setQ] = useState("");
  const [list, reload] = useLoad(() => listSuppliers(ctx(), { search: q }), [q]);
  const [edit, setEdit] = useState<Partial<Supplier> | null>(null);
  const [open, setOpen] = useState<Supplier | null>(null);
  const [receiving, setReceiving] = useState<Supplier | null>(null);
  const owed = (list ?? []).reduce((s, x) => s + Math.max(0, x.balance), 0);
  const [debts, reloadDebts] = useLoad(() => supplierDebts(ctx(), today()), [list]);
  const reloadAll = () => { reload(); reloadDebts(); };

  return (
    <Page
      title={t("suppliers.title")}
      actions={<>
        <Input data-search className="w-56" placeholder={t("common.search")} value={q} onChange={(e) => setQ(e.target.value)} />
        <ExportButtons disabled={!list} base={t("suppliers.title")} build={() => ({
          title: t("suppliers.title"), dir: i18n.language === "ar" ? "rtl" : "ltr", subtitle: exportSubtitle(),
          tables: [{
            title: t("suppliers.title"), head: [t("common.name"), t("common.phone"), t("suppliers.lastDelivery"), t("suppliers.owed")], kinds: ["text", "text", "text", "money"],
            rows: (list ?? []).map((s) => [s.name, s.phone, s.last_purchase_at ? fmtDateTime(s.last_purchase_at) : "", s.balance]),
            total: ["", "", "", owed],
          }],
        })} />
        {canManage && <Button hotkey="Alt+N|Insert" data-tour="supplier-add" variant="primary" onClick={() => setEdit({})}><Icon name="plus" className="size-4" /> {t("suppliers.new")}</Button>}
      </>}
    >
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("suppliers.count")} value={list?.length ?? "…"} />
        <Stat label={t("suppliers.totalOwed")} value={money(owed)} tone={owed > 0 ? "bad" : "good"} />
        <Stat label={t("debts.overdue")} value={money(debts?.overdue ?? 0)} tone={debts?.overdue ? "bad" : undefined} />
        <Stat label={t("debts.dueSoon")} value={money(debts?.dueSoon ?? 0)} />
      </div>
      {debts && debts.deliveries.length > 0 && (
        <Card tour="debts" title={t("debts.title")} className="mb-4">
          <Table head={[t("suppliers.title"), t("suppliers.delivery"), t("common.date"), t("debts.dueOn"), t("debts.unpaid"), ""]}>
            {debts.deliveries.slice(0, 8).map((d) => (
              <tr key={`${d.supplier_id}-${d.purchase_id ?? d.date}`} {...rowProps(() => { const sup = list?.find((x) => x.id === d.supplier_id); if (sup) setOpen(sup); })}>
                <td className="px-3 py-2 font-semibold">{d.supplier_name}</td>
                <td className="num px-3 py-2">{d.number ? `BR ${d.number}` : "—"}{d.reference ? ` · ${d.reference}` : ""}</td>
                <td className="px-3 py-2 text-muted">{fmtDay(d.date, i18n.language as "ar" | "fr")}</td>
                <td className="px-3 py-2"><DueBadge d={d} /></td>
                <td className="num px-3 py-2 font-bold text-rose-700">{money(d.unpaid)}</td>
                <td className="px-3 py-2 text-end">
                  {d.supplier_phone && <Button size="sm" variant="ghost" title="WhatsApp" onClick={(e) => { e.stopPropagation(); void openWhatsApp(d.supplier_phone, t("debts.waAsk", { name: d.supplier_name, number: d.number ?? "", amount: money(d.unpaid), shop: usePos.getState().shop?.name ?? "" })); }}><Icon name="whatsapp" className="size-4" /></Button>}
                </td>
              </tr>
            ))}
          </Table>
          {debts.deliveries.length > 8 && <p className="mt-2 text-xs text-muted">{t("debts.more", { n: debts.deliveries.length - 8 })}</p>}
        </Card>
      )}
      <Table tour="suppliers-table" head={[t("common.name"), t("common.phone"), t("suppliers.lastDelivery"), t("suppliers.owed"), ""]} empty={t("suppliers.empty")}>
        {(list ?? []).map((s) => (
          <tr key={s.id} {...rowProps(() => setOpen(s))}>
            <td className="px-3 py-2 font-semibold">{s.name}</td>
            <td className="num px-3 py-2">{s.phone || "—"}</td>
            <td className="px-3 py-2 text-muted">{s.last_purchase_at ? fmtDateTime(s.last_purchase_at) : "—"}</td>
            <td className={cx("num px-3 py-2 font-bold", s.balance > 0 && "text-rose-700")}>{money(s.balance)}</td>
            <td className="px-3 py-2 text-end">
              {canManage && <Button size="sm" variant="primary" onClick={(e) => { e.stopPropagation(); setReceiving(s); }}><Icon name="inventory" className="size-4" />{t("suppliers.receive")}</Button>}
            </td>
          </tr>
        ))}
      </Table>

      {edit && <SupplierEditor value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reloadAll(); }} />}
      {open && (
        <SupplierAccount
          supplier={open}
          canManage={canManage}
          onClose={() => setOpen(null)}
          onEdit={() => { setEdit(open); setOpen(null); }}
          onReceive={() => { setReceiving(open); setOpen(null); }}
          onChanged={() => { reloadAll(); }}
        />
      )}
      {receiving && <ReceiveDialog supplier={receiving} onClose={() => setReceiving(null)} onDone={() => { setReceiving(null); reloadAll(); }} />}
    </Page>
  );
}

function DueBadge({ d }: { d: UnpaidDelivery }) {
  const { t, i18n } = useTranslation();
  if (!d.due_on) return <span className="text-muted">—</span>;
  const tone = d.status === "overdue" ? "red" : d.status === "soon" ? "amber" : "slate";
  return <Badge tone={tone}>{d.status === "overdue" ? `${t("debts.late")} · ` : ""}{fmtDay(d.due_on, i18n.language as "ar" | "fr")}</Badge>;
}

function SupplierEditor({ value, onClose, onSaved }: { value: Partial<Supplier>; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [v, setV] = useState({ name: value.name ?? "", phone: value.phone ?? "", address: value.address ?? "", nif: value.nif ?? "", notes: value.notes ?? "" });
  const [terms, setTerms] = useState<number | null>(value.terms_days ?? 0);
  const set = (k: keyof typeof v, s: string) => setV({ ...v, [k]: s });
  return (
    <Modal
      title={value.id ? t("common.edit") : t("suppliers.new")}
      onClose={onClose}
      footer={<>
        {value.id && <Button variant="ghost" className="me-auto text-rose-600" onClick={async () => { if (await attempt(() => deleteSupplier(ctx(), actor(), value.id!))) onSaved(); }}>{t("common.delete")}</Button>}
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" disabled={!v.name.trim()} onClick={async () => { if (await attempt(() => saveSupplier(ctx(), actor(), { id: value.id, ...v, termsDays: terms ?? 0 }), t("common.saved"))) onSaved(); }}>{t("common.save")}</Button>
      </>}
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("common.name")}><Input autoFocus value={v.name} onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label={t("common.phone")}><Input dir="ltr" value={v.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
          <Field label={t("settings.address")}><Input value={v.address} onChange={(e) => set("address", e.target.value)} /></Field>
          <Field label={`${t("settings.nif")} (${t("common.optional")})`}><Input dir="ltr" value={v.nif} onChange={(e) => set("nif", e.target.value)} /></Field>
        </div>
        <div className="grid grid-cols-[1fr_2fr] gap-3">
          <Field label={t("debts.terms")} hint={t("debts.termsHint")}><MoneyInput value={terms} onChange={setTerms} /></Field>
          <Field label={`${t("common.note")} (${t("common.optional")})`}><Input value={v.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
        </div>
      </div>
    </Modal>
  );
}

function SupplierAccount({ supplier, canManage, onClose, onEdit, onReceive, onChanged }: {
  supplier: Supplier;
  canManage: boolean;
  onClose: () => void;
  onEdit: () => void;
  onReceive: () => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const money = useMoney();
  const [entries, reload] = useLoad(() => supplierLedger(ctx(), supplier.id), [supplier.id]);
  const balance = entries?.[0]?.balance ?? supplier.balance;
  const [paying, setPaying] = useState(false);
  const [amount, setAmount] = useState<number | null>(null);
  const [method, setMethod] = useState<Method>("cash");
  const [justPaid, setJustPaid] = useState<{ amount: number; method: Method } | null>(null);
  const shift = usePos((s) => s.shift);
  const shopName = usePos((s) => s.shop?.name ?? "");
  const pay = async () => {
    const paid = { amount: amount ?? 0, method };
    if (await attempt(() => paySupplier(ctx(), actor(), { supplierId: supplier.id, ...paid }), t("common.saved"))) {
      play("success"); setPaying(false); setAmount(null); reload(); onChanged(); setJustPaid(paid);
    }
  };
  const notify = () => {
    const text = justPaid
      ? t("debts.waPaid", { name: supplier.name, amount: money(justPaid.amount), method: t(`suppliers.methods.${justPaid.method}`), balance: money(balance), shop: shopName })
      : t("debts.waBalance", { name: supplier.name, balance: money(balance), shop: shopName });
    void openWhatsApp(supplier.phone, text);
  };
  return (
    <Modal
      wide
      title={supplier.name}
      onClose={onClose}
      footer={canManage ? <>
        <Button hotkey="Alt+E" variant="ghost" className="me-auto" onClick={onEdit}><Icon name="edit" className="size-4" /> {t("common.edit")}</Button>
        <Button hotkey="Alt+W" data-tour="supplier-whatsapp" onClick={notify}><Icon name="whatsapp" className="size-4" /> {justPaid ? t("debts.notifyPaid") : "WhatsApp"}</Button>
        <Button hotkey="Alt+R" onClick={() => setPaying(true)} disabled={balance <= 0}>{t("suppliers.pay")}</Button>
        <Button hotkey="Alt+N|Insert" variant="primary" onClick={onReceive}>{t("suppliers.receive")}</Button>
      </> : undefined}
    >
      <div className="mb-4 flex items-center justify-between rounded-2xl bg-surface p-4">
        <span className="text-muted">{t("suppliers.owed")}</span>
        <span className={cx("num text-3xl font-bold", balance > 0 ? "text-rose-700" : "text-brand-700")}>{money(balance)}</span>
      </div>
      {paying && (
        <div className="mb-4 grid animate-rise grid-cols-[1fr_1fr_auto] items-end gap-3 rounded-2xl p-3 ring-1 ring-line">
          <Field label={t("common.amount")}><MoneyInput autoFocus value={amount} onChange={setAmount} onEnter={pay} placeholder={String(balance)} /></Field>
          <Field label={t("suppliers.method")} hint={method === "cash" && shift ? t("suppliers.cashFromDrawer") : undefined}>
            <Select value={method} onChange={(e) => setMethod(e.target.value as Method)}>
              {(["cash", "transfer", "cheque"] as Method[]).map((m) => <option key={m} value={m}>{t(`suppliers.methods.${m}`)}</option>)}
            </Select>
          </Field>
          <Button variant="primary" className="h-11" disabled={!amount} onClick={pay}>{t("common.confirm")}</Button>
        </div>
      )}
      <Table head={[t("common.date"), t("inventory.kind"), t("common.note"), t("common.amount"), t("suppliers.owed")]} empty={t("inventory.noMoves")}>
        {(entries ?? []).map((e) => (
          <tr key={e.id}>
            <td className="px-3 py-2 text-muted">{fmtDateTime(e.created_at)}</td>
            <td className="px-3 py-2">{e.kind === "purchase" ? <Badge tone="amber">{t("suppliers.delivery")} {e.purchase_number}</Badge> : <Badge tone="green">{t(`suppliers.methods.${e.method}`)}</Badge>}</td>
            <td className="px-3 py-2 text-muted">{e.reference || e.note || "—"}</td>
            <td className={cx("num px-3 py-2 font-semibold", e.amount < 0 && "text-brand-700")}>{money(e.amount)}</td>
            <td className="num px-3 py-2">{money(e.balance)}</td>
          </tr>
        ))}
      </Table>
    </Modal>
  );
}

interface Line { item: Item; qty: number; cost: number; expiresOn?: string }

/** Delivery note: scan or search each product, enter quantity and unit cost, pay now or later. */
function ReceiveDialog({ supplier, onClose, onDone }: { supplier: Supplier; onClose: () => void; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const [items] = useLoad(() => listItems(ctx()), []);
  const [lines, setLines] = useState<Line[]>([]);
  const [q, setQ] = useState("");
  const [reference, setReference] = useState("");
  const [paid, setPaid] = useState<number | null>(null);
  const [method, setMethod] = useState<Method>("cash");
  const [dueOn, setDueOn] = useState(supplier.terms_days ? addDays(today(), supplier.terms_days) : "");
  const [orders] = useLoad(() => listSupplierOrders(ctx(), { supplierId: supplier.id, open: true }), [supplier.id]);
  const [fromOrder, setFromOrder] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const expiryOn = usePos((s) => s.modules.has(EXPIRY_KEY));
  const products = (items ?? []).filter((i) => i.kind === "product");
  const matches = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return products.filter((i) => i.name_ar.includes(s) || i.name_fr.toLowerCase().includes(s) || i.barcode?.startsWith(s)).slice(0, 6);
  }, [q, products]);
  const total = lines.reduce((s, l) => s + l.qty * l.cost, 0);
  const add = (item: Item) => {
    play("add");
    setQ("");
    setLines((ls) => (ls.some((l) => l.item.id === item.id) ? ls.map((l) => (l.item.id === item.id ? { ...l, qty: l.qty + 1 } : l)) : [...ls, { item, qty: 1, cost: item.cost ?? 0 }]));
  };
  const onScan = async (code: string) => {
    const item = products.find((i) => i.barcode === code) ?? (await findItemByBarcode(ctx(), code));
    if (item && item.kind === "product") add(item);
    else usePos.getState().toast("error", `${t("checkout.unknownBarcode")}: ${code}`);
  };
  const loadOrder = (id: string) => {
    const o = orders?.find((x) => x.id === id);
    if (!o) return;
    play("add");
    setFromOrder(id);
    setLines(o.lines.flatMap((l) => {
      const item = products.find((i) => i.id === l.itemId);
      return item ? [{ item, qty: l.qty, cost: item.cost ?? l.unitCost ?? 0 }] : [];
    }));
  };
  const save = async () => {
    setBusy(true);
    const ok = await attempt(async () => {
      const p = await receivePurchase(ctx(), actor(), {
      supplierId: supplier.id,
      reference,
      lines: lines.map((l) => ({ itemId: l.item.id, qty: l.qty, unitCost: l.cost, expiresOn: l.expiresOn || undefined })),
      payment: paid ? { amount: paid, method } : undefined,
      dueOn: paid && paid >= total ? null : dueOn || null,
      });
      if (fromOrder) await closeSupplierOrder(ctx(), actor(), fromOrder, "received", p.id);
    }, t("common.saved"));
    setBusy(false);
    if (ok) { play("success"); onDone(); }
  };
  return (
    <Modal
      wide
      title={`${t("suppliers.receive")} · ${supplier.name}`}
      onClose={onClose}
      footer={<>
        <span className="me-auto text-sm text-muted">{t("checkout.total")} <b className="num text-xl text-ink">{money(total)}</b></span>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" disabled={!lines.length || busy || lines.some((l) => l.qty <= 0)} onClick={save}>{t("suppliers.receiveConfirm")}</Button>
      </>}
    >
      <ScanListener onScan={onScan} />
      <div className="space-y-4">
        {orders && orders.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-brand-50 p-3 text-sm">
            <Icon name="truck" className="size-4 text-brand-700" /><span className="font-semibold text-brand-900">{t("reorder.openOrders")}</span>
            {orders.map((o) => (
              <Button key={o.id} size="sm" variant={fromOrder === o.id ? "primary" : "secondary"} onClick={() => loadOrder(o.id)}>
                {t("reorder.loadOrder", { n: o.number })} · {fmtDay(o.created_at.slice(0, 10), lang)}
              </Button>
            ))}
          </div>
        )}
        <div className="grid grid-cols-[1fr_200px] gap-3">
          <div className="relative">
            <Field label={t("suppliers.addProduct")} hint={t("suppliers.scanHint")}>
              <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && matches[0]) { e.preventDefault(); add(matches[0]); } }} placeholder={t("common.search")} />
            </Field>
            {matches.length > 0 && (
              <ul className="absolute inset-x-0 top-[72px] z-10 overflow-hidden rounded-xl bg-white shadow-lg ring-1 ring-line">
                {matches.map((i) => (
                  <li key={i.id}><button className="flex w-full justify-between px-3 py-2 text-start hover:bg-surface" onClick={() => add(i)}><span className="font-semibold">{itemName(i, lang)}</span><span className="num text-sm text-muted">{i.barcode ?? ""}</span></button></li>
                ))}
              </ul>
            )}
          </div>
          <Field label={`${t("suppliers.reference")} (${t("common.optional")})`}><Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="FA-0123" /></Field>
        </div>
        <Table head={[t("common.name"), t("common.qty"), t("inventory.unitCost"), ...(expiryOn ? [t("expiry.date")] : []), t("common.total"), ""]} empty={t("suppliers.noLines")}>
          {lines.map((l, i) => (
            <tr key={l.item.id}>
              <td className="px-3 py-2 font-semibold">{itemName(l.item, lang)}</td>
              <td className="w-28 px-3 py-1"><MoneyInput value={l.qty} onChange={(n) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: n ?? 0 } : x)))} /></td>
              <td className="w-36 px-3 py-1"><MoneyInput value={l.cost} onChange={(n) => setLines(lines.map((x, j) => (j === i ? { ...x, cost: n ?? 0 } : x)))} /></td>
              {expiryOn && <td className="w-44 px-3 py-1"><Input type="date" value={l.expiresOn ?? ""} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, expiresOn: e.target.value } : x)))} /></td>}
              <td className="num px-3 py-2 font-bold">{money(l.qty * l.cost)}</td>
              <td className="px-3 py-2"><button className="text-rose-700" aria-label={t("common.delete")} onClick={() => setLines(lines.filter((_, j) => j !== i))}>×</button></td>
            </tr>
          ))}
        </Table>
        <div className="grid grid-cols-3 gap-3">
          <Field label={`${t("suppliers.paidNow")} (${t("common.optional")})`} hint={t("suppliers.paidNowHint")}><MoneyInput value={paid} onChange={setPaid} /></Field>
          <Field label={t("suppliers.method")}>
            <Select value={method} onChange={(e) => setMethod(e.target.value as Method)}>
              {(["cash", "transfer", "cheque"] as Method[]).map((m) => <option key={m} value={m}>{t(`suppliers.methods.${m}`)}</option>)}
            </Select>
          </Field>
          <Field label={`${t("debts.dueOn")} (${t("common.optional")})`} hint={supplier.terms_days ? t("debts.termsDays", { n: supplier.terms_days }) : undefined}>
            <Input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
          </Field>
        </div>
      </div>
    </Modal>
  );
}
