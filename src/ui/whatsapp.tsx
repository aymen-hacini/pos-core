import { useState } from "react";
import { useTranslation } from "react-i18next";
import { customerBalance } from "../core/customers";
import { formatDzd } from "../core/money";
import { getSale } from "../core/sales";
import { waNumber } from "../core/whatsapp";
import { LOYALTY_KEY, pointsBalance, salePoints } from "../modules/loyalty";
import { saleText, type TextWords } from "../printing/receipt-text";
import { Button, Field, Input, Modal, useLoad } from "./components/kit";
import { Icon } from "./components/icons";
import { openWhatsApp } from "./external";
import { i18n } from "../i18n";
import { ctx, usePos } from "./store";

/** The receipt as a WhatsApp message, in the till's language. */
export async function buildSaleText(saleId: string, lang: "ar" | "fr"): Promise<string> {
  const sale = await getSale(ctx(), saleId);
  if (!sale) return "";
  const shop = usePos.getState().shop!;
  const loyaltyOn = usePos.getState().modules.has(LOYALTY_KEY);
  const words = i18n.getResourceBundle(lang, "translation").receipt as TextWords;
  const extra: Parameters<typeof saleText>[4] = {};
  if (sale.customer_id) {
    extra.balance = await customerBalance(ctx().db, sale.customer_id);
    if (loyaltyOn) extra.points = { earned: await salePoints(ctx().db, sale.id), balance: await pointsBalance(ctx().db, sale.customer_id) };
  }
  return saleText(shop, sale, lang, words, extra);
}

/** Sends a receipt by WhatsApp: the customer's number (or one typed now), the text shown before sending. */
export function WhatsAppReceipt({ saleId, phone, onClose }: { saleId: string; phone: string; onClose: () => void }) {
  const { t, i18n: i } = useTranslation();
  const [to, setTo] = useState(phone);
  const [text] = useLoad(() => buildSaleText(saleId, i.language as "ar" | "fr"), [saleId, i.language]);
  const valid = !to.trim() || waNumber(to) !== null;
  return (
    <Modal title={t("whatsapp.receiptTitle")} onClose={onClose} footer={<>
      <Button onClick={onClose}>{t("common.cancel")}</Button>
      <Button variant="primary" disabled={!text || !valid} onClick={() => { void openWhatsApp(to, text ?? ""); onClose(); }}><Icon name="whatsapp" className="size-4" /> {t("whatsapp.open")}</Button>
    </>}>
      <div className="space-y-3">
        <Field label={t("common.phone")} hint={t("whatsapp.phoneHint")}><Input autoFocus dir="ltr" inputMode="tel" value={to} onChange={(e) => setTo(e.target.value)} placeholder="0550 12 34 56" /></Field>
        <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-xl bg-[#e7ffdb] p-3 font-sans text-sm leading-relaxed text-ink ring-1 ring-emerald-200">{text}</pre>
      </div>
    </Modal>
  );
}

/** Reminder of what a customer owes (kridi), politely worded. */
export function kridiText(c: { name: string; balance: number }, lang: "ar" | "fr"): string {
  const shop = usePos.getState().shop!;
  const words = i18n.getResourceBundle(lang, "translation").receipt as TextWords;
  return i18n.t("whatsapp.kridi", { lng: lang, name: c.name, amount: formatDzd(c.balance, "latin", words.currency), shop: shop.name, phone: shop.phone });
}
