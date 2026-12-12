/**
 * WhatsApp without a paid API: a wa.me link opens WhatsApp (the app or
 * WhatsApp Web) on the chat with the message already typed; the shop presses
 * Send. Works with the shop's own number and costs nothing.
 */

/**
 * An Algerian phone number in international form, digits only (213…), or null.
 * Accepts 0550 12 34 56, +213 550 123 456, 00213550123456, 213550123456 and
 * landlines (021 …). A foreign number already in international form is kept.
 */
export function waNumber(phone: string | null | undefined): string | null {
  if (!phone) return null;
  let d = phone.replace(/[^\d+]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  else if (d.startsWith("00")) d = d.slice(2);
  else if (d.startsWith("0") && (d.length === 10 || d.length === 9)) d = `213${d.slice(1)}`;
  else if ((d.length === 9 && /^[567]/.test(d))) d = `213${d}`;
  d = d.replace(/\D/g, "");
  if (d.startsWith("2130")) d = `213${d.slice(4)}`;
  if (d.startsWith("213")) return d.length === 12 || d.length === 11 ? d : null;
  return d.length >= 8 && d.length <= 15 ? d : null;
}

/** The link that opens the chat with `text` typed in. No number: WhatsApp asks whom to send it to. */
export function waLink(phone: string | null | undefined, text: string): string {
  const n = waNumber(phone);
  return `https://wa.me/${n ?? ""}?text=${encodeURIComponent(text)}`;
}
