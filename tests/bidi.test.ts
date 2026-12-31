import { describe, expect, it } from "vitest";
import { isolateNumbers, stripBidi } from "../src/core/bidi";
import { formatDzd } from "../src/core/money";
import { buildXlsx } from "../src/core/export/xlsx";
import { i18n } from "../src/i18n";

/** Shows the invisible marks: [ ] around a protected number, _ for a no-break space. */
const show = (s: string) => s.replace(/\u2066/g, "[").replace(/\u2069/g, "]").replace(/\u00a0/g, "_");

describe("numbers inside Arabic text", () => {
  it("never leaves a plain space between thousands", () => {
    expect(show(formatDzd(3200, "latin", "دج"))).toBe("3_200 دج");
    expect(show(formatDzd(-1250000, "latin", "دج"))).toBe("[-1_250_000] دج");
    expect(show(formatDzd(3200, "arabic", "دج"))).toBe("[٣_٢٠٠] دج");
  });

  it("protects amounts, phones, signs and sums, and leaves the rest alone", () => {
    expect(show(isolateNumbers("السقف 5 000 000 دج"))).toBe("السقف [5 000 000] دج");
    expect(show(isolateNumbers("اتصل بنا: 0550 12 34 56."))).toBe("اتصل بنا: [0550 12 34 56].");
    expect(show(isolateNumbers("المشروبات −20%، والعرض 2+1"))).toBe("المشروبات [−20%]، والعرض [2+1]");
    expect(show(isolateNumbers("كوكا 6×33 سل"))).toBe("كوكا [6×33] سل");
    expect(show(isolateNumbers(`3 × ${formatDzd(3200, "latin", "دج")}`))).toBe("[3 × 3_200] دج");
    // Already in order without help, or not Arabic: unchanged.
    for (const s of ["ماء 1.5 ل", "يوم 31/12/2026", "Week-end −5 %", `الباقي ${formatDzd(-41, "latin", "دج")}`]) expect(isolateNumbers(s)).toBe(s);
  });

  it("covers every Arabic sentence the app builds", () => {
    const t = i18n.getFixedT("ar");
    expect(show(t("taxes.ceiling", { amount: formatDzd(8000000, "latin", "دج") }))).toContain("8_000_000 دج");
    expect(show(t("promos.kindHint.percent"))).toContain("[−20٪]");
    expect(show(t("whatsapp.phoneHint"))).toContain("[0550 12 34 56]");
  });

  it("keeps the marks out of Excel files", () => {
    const bytes = buildXlsx({ title: "س", dir: "rtl", tables: [{ title: "س", head: ["س"], rows: [[isolateNumbers("كوكا 6×33 سل")]] }] });
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("كوكا 6×33 سل");
    expect(text).toBe(stripBidi(text));
  });
});
