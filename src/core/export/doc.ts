/**
 * One description of an exported document, rendered two ways:
 * an .xlsx workbook (one sheet per table) and a printable HTML page (saved as PDF
 * by the system print dialog, which shapes Arabic text correctly).
 */
import { ARABIC, isolateNumbers } from "../bidi";

export type Cell = string | number | null;
export type ColumnKind = "text" | "money" | "int";

export interface ExportTable {
  title: string;
  head: string[];
  rows: Cell[][];
  kinds?: ColumnKind[];
  /** Optional bold last row, e.g. totals. */
  total?: Cell[];
}

export interface ExportDoc {
  title: string;
  /** Shop name, period, printed date... shown under the title in the PDF. */
  subtitle?: string;
  dir: "ltr" | "rtl";
  /** Headline figures shown as boxes at the top of the PDF (and a first "summary" sheet). */
  summary?: { label: string; value: Cell; kind?: ColumnKind }[];
  tables: ExportTable[];
}

/** Turns the summary boxes into a first table so the workbook carries them too. */
export function withSummarySheet(doc: ExportDoc, summaryTitle: string): ExportTable[] {
  if (!doc.summary?.length) return doc.tables;
  return [
    { title: summaryTitle, head: [summaryTitle, ""], rows: doc.summary.map((s) => [s.label, s.value]), kinds: ["text", doc.summary.every((s) => s.kind === "money") ? "money" : "text"] },
    ...doc.tables,
  ];
}

/** Safe file name from a title: keeps letters of any script, digits, dash. */
export function fileName(base: string, ext: string): string {
  const clean = base.normalize("NFC").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").replace(/\s+/g, "-").replace(/-+/g, "-").slice(0, 80);
  return `${clean || "export"}.${ext}`;
}

const esc = (s: string) => isolateNumbers(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Self-contained printable HTML (A4, repeated table headers, no external assets). */
export function renderHtml(doc: ExportDoc, money: (n: number) => string, lang: string): string {
  const fmt = (v: Cell, kind: ColumnKind | undefined) =>
    v === null || v === "" ? "" : typeof v === "number" && kind === "money" ? money(v) : typeof v === "number" ? v.toLocaleString(lang === "ar" ? "ar-DZ" : "fr-DZ") : String(v);
  // Numbers and phones keep their order inside Arabic pages ("9 500 DA", not "500 9").
  const cell = (v: Cell, k?: ColumnKind) => (typeof v === "number" || (v && !ARABIC.test(v)) ? `<bdi dir="ltr">${esc(fmt(v, k))}</bdi>` : esc(fmt(v, k)));
  const num = (k?: ColumnKind) => (k === "money" || k === "int" ? ' class="n"' : "");
  const tables = doc.tables.map((t) => `
<section>
  <h2>${esc(t.title)}</h2>
  ${t.rows.length === 0 ? '<p class="empty">—</p>' : `<table>
    <thead><tr>${t.head.map((h, c) => `<th${num(t.kinds?.[c])}>${esc(h)}</th>`).join("")}</tr></thead>
    <tbody>${t.rows.map((r) => `<tr>${r.map((v, c) => `<td${num(t.kinds?.[c])}>${cell(v, t.kinds?.[c])}</td>`).join("")}</tr>`).join("")}</tbody>
    ${t.total ? `<tfoot><tr>${t.total.map((v, c) => `<td${num(t.kinds?.[c])}>${cell(v, t.kinds?.[c])}</td>`).join("")}</tr></tfoot>` : ""}
  </table>`}
</section>`).join("");
  const summary = doc.summary?.length
    ? `<div class="sum">${doc.summary.map((s) => `<div><span>${esc(s.label)}</span><b>${cell(s.value, s.kind)}</b></div>`).join("")}</div>`
    : "";
  return `<!DOCTYPE html>
<html lang="${esc(lang)}" dir="${doc.dir}">
<head><meta charset="utf-8"><title>${esc(doc.title)}</title>
<style>
@page { size: A4; margin: 14mm 12mm; }
* { box-sizing: border-box; }
body { font-family: "Cairo", "Segoe UI", Tahoma, Arial, sans-serif; color: #1c2421; font-size: 10.5pt; margin: 0; }
header { border-bottom: 2px solid #1f6f5c; padding-bottom: 6px; margin-bottom: 12px; }
h1 { font-size: 17pt; margin: 0; }
header p { margin: 2px 0 0; color: #5d6964; }
h2 { font-size: 12pt; margin: 16px 0 6px; color: #1f6f5c; }
.sum { display: flex; flex-wrap: wrap; gap: 8px; }
.sum div { border: 1px solid #d6dedb; border-radius: 6px; padding: 6px 10px; min-width: 110px; }
.sum span { display: block; font-size: 8.5pt; color: #5d6964; }
.sum b { font-size: 12pt; font-variant-numeric: tabular-nums; }
table { width: 100%; border-collapse: collapse; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th { text-align: start; background: #eff3f1; font-weight: 700; }
th, td { padding: 4px 6px; border-bottom: 1px solid #e3e8e6; }
.n { text-align: end; font-variant-numeric: tabular-nums; white-space: nowrap; }
tfoot td { font-weight: 700; border-top: 1.5px solid #1c2421; }
.empty { color: #8a9590; }
</style></head>
<body>
<header><h1>${esc(doc.title)}</h1>${doc.subtitle ? `<p>${esc(doc.subtitle)}</p>` : ""}</header>
${summary}
${tables}
</body></html>`;
}
