import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { isTauri } from "../adapters/tauri-db";
import { fileName, renderHtml, withSummarySheet, type ExportDoc } from "../core/export/doc";
import { buildXlsx } from "../core/export/xlsx";
import { Button, errorText, today, useMoney } from "./components/kit";
import { Icon } from "./components/icons";
import { i18n } from "../i18n";
import { usePos } from "./store";

/** Header line shared by every export: shop name and the moment it was made. */
export function exportSubtitle(extra?: string): string {
  const shop = usePos.getState().shop?.name ?? "";
  const made = i18n.t("export.madeOn", { date: new Date().toLocaleString(i18n.language === "ar" ? "ar-DZ" : "fr-DZ", { dateStyle: "medium", timeStyle: "short", hourCycle: "h23" }) });
  return [shop, extra, made].filter(Boolean).join(" · ");
}

async function saveXlsx(doc: ExportDoc, base: string) {
  const bytes = buildXlsx({ ...doc, tables: withSummarySheet(doc, i18n.t("export.summary")) });
  const name = fileName(/\d{4}-\d{2}-\d{2}/.test(base) ? base : `${base}-${today()}`, "xlsx");
  if (isTauri()) {
    const path = await invoke<string>("export_save", { name, data: Array.from(bytes) });
    usePos.getState().toast("ok", i18n.t("export.saved", { path }));
    invoke("export_reveal", { path }).catch(() => {});
  } else {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
}

/** Prints a clean A4 page through a hidden frame; the system dialog offers "Save as PDF". */
function printPdf(doc: ExportDoc, money: (n: number) => string) {
  printHtml(renderHtml(doc, money, i18n.language));
}

/** Prints a full HTML page (A4 documents: exports, quotes) through a hidden frame. */
export function printHtml(html: string) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;inset-inline-end:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  frame.srcdoc = html;
  frame.onload = () => {
    const w = frame.contentWindow!;
    w.addEventListener("afterprint", () => setTimeout(() => frame.remove(), 100));
    w.focus();
    w.print();
    setTimeout(() => frame.isConnected && frame.remove(), 60_000);
  };
  document.body.appendChild(frame);
}

/** "Excel" and "PDF" buttons for a screen. `build` reads fresh data at click time. */
export function ExportButtons({ build, base, disabled }: { build: () => Promise<ExportDoc> | ExportDoc; base: string; disabled?: boolean }) {
  const { t } = useTranslation();
  const money = useMoney();
  const [busy, setBusy] = useState(false);
  const run = async (kind: "xlsx" | "pdf") => {
    setBusy(true);
    try {
      const doc = await build();
      if (kind === "xlsx") await saveXlsx(doc, base);
      else printPdf(doc, money);
    } catch (e) {
      usePos.getState().toast("error", errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-tour="export" className="inline-flex gap-1">
      <Button hotkey="Ctrl+E" size="sm" disabled={disabled || busy} onClick={() => run("xlsx")} title={t("export.excelHint")}>
        <Icon name="download" className="size-4" /> Excel
      </Button>
      <Button hotkey="Ctrl+P" size="sm" disabled={disabled || busy} onClick={() => run("pdf")} title={t("export.pdfHint")}>
        <Icon name="print" className="size-4" /> PDF
      </Button>
    </div>
  );
}
