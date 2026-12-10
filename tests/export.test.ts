import { describe, expect, it } from "vitest";
import { buildXlsx, colName, crc32 } from "../src/core/export/xlsx";
import { fileName, renderHtml, withSummarySheet, type ExportDoc } from "../src/core/export/doc";

const doc: ExportDoc = {
  title: "Ventes <mai>",
  dir: "rtl",
  summary: [{ label: "Net", value: 1500, kind: "money" }],
  tables: [
    { title: "Par article", head: ["Article", "Qté", "Total"], kinds: ["text", "int", "money"], rows: [["قهوة", 3, 600], ["Thé & lait", 2, 900]], total: ["", 5, 1500] },
    { title: "Par article", head: ["x"], rows: [] },
  ],
};

describe("export", () => {
  it("crc32 and column names", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect([colName(0), colName(25), colName(26), colName(701), colName(702)]).toEqual(["A", "Z", "AA", "ZZ", "AAA"]);
  });

  it("builds a zip with one sheet per table and unique sheet names", () => {
    const bytes = buildXlsx({ ...doc, tables: withSummarySheet(doc, "Résumé") });
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("xl/worksheets/sheet3.xml");
    expect(text).toContain('name="Par article 2"');
    expect(text).toContain('rightToLeft="1"');
    expect(text).toContain("<v>600</v>");
    expect(text).toContain("Thé &amp; lait");
    expect(text).toContain("قهوة");
  });

  it("renders escaped printable html", () => {
    const html = renderHtml(doc, (n) => `${n} DA`, "fr");
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("Ventes &lt;mai&gt;");
    expect(html).toContain("1500 DA");
    expect(html).toContain("<tfoot>");
  });

  it("makes safe file names", () => {
    expect(fileName('Ventes 2026/05: "mai"', "xlsx")).toBe("Ventes-202605-mai.xlsx");
    expect(fileName("المبيعات اليوم", "pdf")).toBe("المبيعات-اليوم.pdf");
    expect(fileName("///", "pdf")).toBe("export.pdf");
  });
});
