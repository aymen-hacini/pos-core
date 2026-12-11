import { describe, expect, it } from "vitest";
import { setModuleEnabled } from "../src/core/modules";
import { createSale } from "../src/core/sales";
import { openShift } from "../src/core/shifts";
import { amountInWords, cancelQuote, getQuote, listQuotes, markQuoteConverted, numberToFrench, saveQuote } from "../src/modules/quotes";
import { barbershop } from "./support/fixture";

async function shop() {
  const f = await barbershop();
  await setModuleEnabled(f.db, "quotes", true, new Date().toISOString());
  await openShift(f.ctx, f.owner, 0);
  return f;
}

describe("quotes and pro forma", () => {
  it("writes numbers in French words", () => {
    expect(numberToFrench(71)).toBe("soixante et onze");
    expect(numberToFrench(80)).toBe("quatre-vingts");
    expect(numberToFrench(91)).toBe("quatre-vingt-onze");
    expect(numberToFrench(200)).toBe("deux cents");
    expect(numberToFrench(201)).toBe("deux cent un");
    expect(numberToFrench(1000)).toBe("mille");
    expect(numberToFrench(200000)).toBe("deux cent mille");
    expect(numberToFrench(1_250_380)).toBe("un million deux cent cinquante mille trois cent quatre-vingts");
    expect(amountInWords(21)).toBe("Vingt et un dinars algériens");
  });

  it("creates, edits and sells a quote", async () => {
    const { ctx, owner, byFr, clock } = await shop();
    const gel = byFr("Gel coiffant");
    const q = await saveQuote(ctx, owner, {
      kind: "proforma", clientName: "SARL Bati Plus", clientDetails: "NIF 0001234", validUntil: "2099-01-31",
      lines: [{ itemId: gel.id, name_fr: gel.name_fr, name_ar: gel.name_ar, qty: 10, unitPrice: 350, discount: 100 }], discount: 400,
    });
    expect(q).toMatchObject({ number: 1, total: 3000 });
    clock.advance(60_000);
    const q2 = await saveQuote(ctx, owner, { id: q.id, kind: "proforma", clientName: "SARL Bati Plus", lines: [{ itemId: gel.id, name_fr: gel.name_fr, name_ar: gel.name_ar, qty: 4, unitPrice: 350 }] });
    expect(q2).toMatchObject({ id: q.id, number: 1, total: 1400 });
    let d = (await getQuote(ctx, q.id))!;
    expect(d).toMatchObject({ status: "open", kind: "proforma", client_details: "", lines: [{ qty: 4, line_total: 1400 }] });
    expect(await listQuotes(ctx, { search: "bati" })).toHaveLength(1);
    expect(await listQuotes(ctx, { search: "#1" })).toHaveLength(1);

    const sale = await createSale(ctx, owner, { lines: [{ itemId: gel.id, qty: 4 }], payments: [{ method: "cash", amount: 1400 }] });
    await markQuoteConverted(ctx, owner, q.id, sale.id);
    d = (await getQuote(ctx, q.id))!;
    expect(d).toMatchObject({ status: "converted", sale_number: sale.number });
    await expect(saveQuote(ctx, owner, { id: q.id, kind: "quote", lines: d.lines.map((l) => ({ itemId: l.item_id, name_fr: l.name_fr, name_ar: l.name_ar, qty: 1, unitPrice: 1 })) }))
      .rejects.toMatchObject({ code: "quote_closed" });
    expect(await listQuotes(ctx, { open: true })).toHaveLength(0);
  });

  it("shows expired quotes and cancels with a reason", async () => {
    const { ctx, owner, byFr } = await shop();
    const gel = byFr("Gel coiffant");
    const line = { itemId: gel.id, name_fr: gel.name_fr, name_ar: gel.name_ar, qty: 1, unitPrice: 350 };
    const old = await saveQuote(ctx, owner, { kind: "quote", validUntil: "2020-01-01", lines: [line] });
    expect((await getQuote(ctx, old.id))!.status).toBe("expired");
    await expect(saveQuote(ctx, owner, { kind: "quote", validUntil: "2020-02-30", lines: [line] })).rejects.toMatchObject({ code: "invalid_date" });
    await expect(saveQuote(ctx, owner, { kind: "quote", lines: [{ ...line, discount: 500 }] })).rejects.toMatchObject({ code: "invalid_discount" });
    await expect(cancelQuote(ctx, owner, old.id, "")).rejects.toMatchObject({ code: "reason_required" });
    await cancelQuote(ctx, owner, old.id, "Client parti ailleurs");
    expect((await getQuote(ctx, old.id))!).toMatchObject({ status: "cancelled", cancel_reason: "Client parti ailleurs" });
  });
});
