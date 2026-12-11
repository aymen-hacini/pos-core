import { useState } from "react";
import { useTranslation } from "react-i18next";
import { listItems } from "../core/catalog";
import { getCustomer } from "../core/customers";
import { i18n } from "../i18n";
import { getQuote, saveQuote, type QuoteKind, type QuoteDetail } from "../modules/quotes";
import { addDays } from "../modules/expiry";
import { type Cart, EMPTY } from "./carts";
import { attempt, Button, cx, Field, Input, Modal, Select, today, useMoney } from "./components/kit";
import { Icon } from "./components/icons";
import { optionsLine } from "./options";
import { printQuote } from "./print";
import { actor, ctx, usePos } from "./store";

const VALIDITY = [7, 15, 30, 0] as const;

/** Checkout → Devis: saves the cart as a quote (or updates the one it was loaded from) and prints it. */
export function SaveQuoteDialog({ cart, onClose, onSaved }: { cart: Cart; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const [kind, setKind] = useState<QuoteKind>(cart.quote?.kind ?? "quote");
  const [clientName, setClientName] = useState(cart.quote?.clientName ?? cart.customer?.name ?? "");
  const [details, setDetails] = useState(cart.quote?.clientDetails ?? "");
  const [days, setDays] = useState<number>(15);
  const [note, setNote] = useState(cart.quote?.note ?? "");
  const total = cart.lines.reduce((s, l) => s + l.qty * l.unitPrice - l.discount, 0) - cart.discount;
  const save = async () => {
    let id = "";
    const ok = await attempt(async () => {
      ({ id } = await saveQuote(ctx(), actor(), {
        id: cart.quote?.id, kind, customerId: cart.customer?.id ?? null, clientName, clientDetails: details, note,
        validUntil: days ? addDays(today(), days) : null, discount: cart.discount,
        lines: cart.lines.map((l) => {
          const extra = l.options?.length ? ` (${optionsLine(l.options, "fr")})` : "";
          const extraAr = l.options?.length ? ` (${optionsLine(l.options, "ar")})` : "";
          return { itemId: l.itemId, name_fr: l.name_fr + extra, name_ar: l.name_ar + extraAr, qty: l.qty, unitPrice: l.unitPrice, discount: l.discount, grams: l.grams ?? null };
        }),
      }));
    }, t("common.saved"));
    if (!ok) return;
    void printQuote(id);
    onSaved();
  };
  return (
    <Modal title={cart.quote ? t("quotes.update", { n: cart.quote.number }) : t("quotes.save")} onClose={onClose}
      footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" onClick={save}><Icon name="print" className="size-4" /> {t("quotes.savePrint")} · {money(total)}</Button></>}>
      <div data-tour="quote-form" className="space-y-3">
        <div className="flex gap-1 rounded-xl bg-surface p-1">
          {(["quote", "proforma"] as QuoteKind[]).map((k) => (
            <button key={k} type="button" onClick={() => setKind(k)} className={cx("flex-1 rounded-lg px-3 py-2 text-sm font-semibold", kind === k ? "bg-white text-ink shadow-sm ring-1 ring-line" : "text-muted")}>{t(`quotes.kind.${k}`)}</button>
          ))}
        </div>
        <Field label={t("quotes.client")}><Input autoFocus value={clientName} onChange={(e) => setClientName(e.target.value)} /></Field>
        <Field label={`${t("quotes.clientDetails")} (${t("common.optional")})`} hint={t("quotes.clientDetailsHint")}>
          <textarea rows={2} className="w-full rounded-[var(--radius-ctl)] border border-line px-3 py-2 outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-100" value={details} onChange={(e) => setDetails(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("quotes.validity")}>
            <Select value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {VALIDITY.map((d) => <option key={d} value={d}>{d ? t("quotes.days", { n: d }) : t("quotes.noLimit")}</option>)}
            </Select>
          </Field>
          <Field label={`${t("common.note")} (${t("common.optional")})`}><Input value={note} placeholder={t("quotes.notePlaceholder")} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
      </div>
    </Modal>
  );
}

/** Puts a quote's lines in the checkout at the quoted prices; paying it marks the quote as sold. */
export async function loadQuoteToCheckout(id: string): Promise<boolean> {
  const q: QuoteDetail | undefined = await getQuote(ctx(), id);
  if (!q) return false;
  const items = new Map((await listItems(ctx())).map((i) => [i.id, i]));
  const lines = q.lines.flatMap((l) => {
    const it = l.item_id ? items.get(l.item_id) : undefined;
    if (!it) return [];
    return [{
      key: crypto.randomUUID(), itemId: it.id, name_ar: it.name_ar, name_fr: it.name_fr, kind: it.kind,
      listPrice: l.grams ? l.unit_price : it.price, unitPrice: l.unit_price, qty: l.qty, discount: l.discount, staffId: null,
      ...(l.grams ? { grams: l.grams, perKg: it.price } : {}),
    }];
  });
  if (lines.length < q.lines.length) usePos.getState().toast("error", i18n.t("quotes.missingItems"));
  const c = q.customer_id ? await getCustomer(ctx(), q.customer_id) : undefined;
  const customer = c ? { id: c.id, name: c.name, balance: c.balance, credit_limit: c.credit_limit } : null;
  const cart: Cart = {
    ...EMPTY, lines, discount: q.discount, customer,
    quote: { id: q.id, number: q.number, kind: q.kind, clientName: q.client_name, clientDetails: q.client_details, note: q.note },
  };
  usePos.setState({ pendingCart: cart });
  usePos.getState().go("checkout");
  return true;
}
