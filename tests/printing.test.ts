import { describe, expect, it } from "vitest";
import { raster, receiptBytes, toMono } from "../src/printing/escpos";
import { saleReceipt, zReportReceipt, type ReceiptLabels } from "../src/printing/receipt";
import { fr } from "../src/i18n/fr";
import { ar } from "../src/i18n/ar";
import { createSale, getSale } from "../src/core/sales";
import { closeShift, getOpenShift, openShift } from "../src/core/shifts";
import { getShop } from "../src/core/shop";
import { zReport } from "../src/core/reports";
import { barbershop } from "./support/fixture";

describe("ESC/POS encoding", () => {
  it("packs grayscale into 1-bit rows padded to a byte", () => {
    // 10x2 image: first row black at x=0 and x=9, second row white.
    const gray = new Uint8Array(20).fill(255);
    gray[0] = 0;
    gray[9] = 0;
    const m = toMono(gray, 10, 2);
    expect(m.width).toBe(16);
    expect([...m.data]).toEqual([0b10000000, 0b01000000, 0, 0]);
  });

  it("writes GS v 0 headers per band", () => {
    const m = { width: 16, height: 3, data: new Uint8Array(6).fill(0xff) };
    const out = raster(m, 2);
    expect(out.slice(0, 8)).toEqual([0x1d, 0x76, 0x30, 0, 2, 0, 2, 0]);
    expect(out.slice(12, 20)).toEqual([0x1d, 0x76, 0x30, 0, 2, 0, 1, 0]);
    expect(out.length).toBe(8 + 4 + 8 + 2);
  });

  it("adds init, drawer kick and cut when asked", () => {
    const bytes = receiptBytes({ width: 8, height: 1, data: new Uint8Array([0]) }, { cut: true, drawer: true });
    expect([...bytes.slice(0, 2)]).toEqual([0x1b, 0x40]);
    expect([...bytes.slice(2, 7)]).toEqual([0x1b, 0x70, 0, 0x19, 0xfa]);
    expect([...bytes.slice(-4)]).toEqual([0x1d, 0x56, 0x42, 0]);
  });
});

describe("receipt layout", () => {
  it("lists lines, barber, totals and change in Arabic, with French names on bilingual receipts", async () => {
    const { ctx, cashier, barberA, byFr } = await barbershop();
    await openShift(ctx, cashier, 0);
    const s = await createSale(ctx, cashier, {
      lines: [{ itemId: byFr("Coupe homme").id, qty: 1, staffId: barberA }],
      payments: [{ method: "cash", amount: 400, tendered: 1000 }],
    });
    const shop = (await getShop(ctx))!;
    const sale = (await getSale(ctx, s.id))!;
    const blocks = saleReceipt(shop, sale, { lang: "ar", bilingual: true, numerals: "latin", labels: ar.receipt as ReceiptLabels, altLabels: fr.receipt as ReceiptLabels });
    const text = JSON.stringify(blocks);
    expect(text).toContain("حلاقة رجالية");
    expect(text).toContain("Coupe homme");
    expect(text).toContain("Barber A");
    expect(blocks).toContainEqual(expect.objectContaining({ type: "row", right: "600 دج" }));
  });

  it("builds a Z-report with expected, counted and difference", async () => {
    const { ctx, owner, byFr } = await barbershop();
    await openShift(ctx, owner, 1000);
    await createSale(ctx, owner, { lines: [{ itemId: byFr("Gel coiffant").id, qty: 1 }], payments: [{ method: "cash", amount: 350 }] });
    const shift = (await getOpenShift(ctx))!;
    await closeShift(ctx, owner, { counts: [{ value: 1000, kind: "note", count: 1 }, { value: 200, kind: "note", count: 1 }, { value: 100, kind: "coin", count: 1 }] });
    const z = await zReport(ctx, shift.id);
    const blocks = zReportReceipt((await getShop(ctx))!, z, { lang: "fr", bilingual: false, numerals: "latin", labels: fr.receipt as ReceiptLabels });
    expect(blocks).toContainEqual(expect.objectContaining({ left: fr.receipt.expectedCash, right: "1\u00a0350 DA" }));
    expect(blocks).toContainEqual(expect.objectContaining({ left: fr.receipt.difference, right: "\u2066-50\u2069 DA" }));
  });
});
