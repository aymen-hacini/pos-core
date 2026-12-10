/**
 * Barcode module (grocery, boutique, any shop that sells packaged goods).
 *
 * No tables of its own: the barcode lives on core `item.barcode` (unique among
 * live items). Turning the module on adds, in the UI, scan-to-add in the
 * catalog, quick product creation when an unknown code is scanned at the
 * checkout, scan-to-restock in the stock screen, and in-store codes for loose
 * goods. Scanning a known code at the checkout always works.
 */
import type { Db } from "../../core/db/types";
import type { ModuleManifest } from "../../core/modules";

export const BARCODE_KEY = "barcode";

export const barcodeModule: ModuleManifest = {
  key: BARCODE_KEY,
  migrations: [],
};

/** GS1 mod-10 check digit for the digits before it (EAN-8, UPC-A, EAN-13). */
export function gs1CheckDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const d = body.charCodeAt(body.length - 1 - i) - 48;
    sum += i % 2 === 0 ? d * 3 : d;
  }
  return (10 - (sum % 10)) % 10;
}

/** True for an EAN-8, UPC-A or EAN-13 code whose check digit is right. */
export function isValidGs1(code: string): boolean {
  if (!/^(\d{8}|\d{12}|\d{13})$/.test(code)) return false;
  return gs1CheckDigit(code.slice(0, -1)) === Number(code.at(-1));
}

/**
 * Scanners sometimes add spaces or a stray prefix; keep what a person would read.
 * Letters stay (Code 128 labels can hold them), case is kept.
 */
export function normalizeBarcode(raw: string): string {
  return raw.replace(/[\s\u0000-\u001f]/g, "");
}

/** Prefix 200 is reserved by GS1 for in-store use, so it never clashes with a maker's code. */
export const INTERNAL_PREFIX = "200";

/** Next free in-store EAN-13 (2000000000015, 2000000000022, ...). */
export async function nextInternalBarcode(db: Db): Promise<string> {
  const rows = await db.select<{ barcode: string }>(
    "SELECT barcode FROM item WHERE barcode LIKE ? AND length(barcode) = 13",
    [`${INTERNAL_PREFIX}%`],
  );
  let max = 0;
  for (const r of rows) max = Math.max(max, Number(r.barcode.slice(3, 12)) || 0);
  const body = INTERNAL_PREFIX + String(max + 1).padStart(9, "0");
  return body + gs1CheckDigit(body);
}
