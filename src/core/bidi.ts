/**
 * Keeps numbers readable inside Arabic (right-to-left) text. Digits joined by a
 * plain space, a sign or "×" are laid out as separate pieces there, last piece
 * first: "3 200" shows as "200 3", "−5%" as "5%−", "2+1" as "1+2".
 */
const LRI = "\u2066"; // left-to-right isolate
const PDI = "\u2069"; // end of isolate

/** A number, date, phone or small sum: digit groups joined by one separator, or by a spaced operator. */
const RUN = /(?<![0-9٠-٩\u2066])[-−–+]?[0-9٠-٩]+(?:(?:[ \u00a0.,:/+×=–−-]| [+×=–−-] )[0-9٠-٩]+)*[%٪]?/g;
/** Only these joins get reordered; ".", ",", ":", "/" and no-break spaces already hold digits together. */
const FRAGILE = /[-−–+×= ]/;
export const ARABIC = /[\u0600-\u06ff]/;

/** Marks text as one left-to-right piece, whatever surrounds it. */
export const isolateLtr = (s: string) => `${LRI}${s}${PDI}`;

/** Protects every number in an Arabic text; other text comes back unchanged. */
export function isolateNumbers(s: string): string {
  if (!ARABIC.test(s)) return s;
  return s.replace(RUN, (m) => (FRAGILE.test(m) ? isolateLtr(m) : m));
}

/** Removes the marks, for files read by other programs (Excel). */
export const stripBidi = (s: string) => s.replace(/[\u2066\u2069]/g, "");
