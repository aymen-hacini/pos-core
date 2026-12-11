import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../adapters/tauri-db";
import { receiptBytes, PAPER_DOTS, type PaperWidth } from "./escpos";
import type { Block } from "./receipt";
import { renderBlocks } from "./render";

export type PrinterTarget =
  | { kind: "none" }
  | { kind: "windows"; name: string }
  | { kind: "network"; host: string; port?: number }
  | { kind: "device"; path: string };

export interface PrinterConfig {
  target: PrinterTarget;
  paper: PaperWidth;
  cut: boolean;
  /** Open the cash drawer on cash sales. */
  drawer: boolean;
  autoPrint: boolean;
  /** Kitchen tickets go here (restaurants); null: the receipt printer. */
  kitchen?: PrinterTarget | null;
}

export const DEFAULT_PRINTER: PrinterConfig = {
  target: { kind: "none" },
  paper: 80,
  cut: true,
  drawer: true,
  autoPrint: true,
};

export async function listSystemPrinters(): Promise<string[]> {
  if (!isTauri()) return [];
  return invoke<string[]>("printer_list");
}

export type PreviewHandler = (canvas: HTMLCanvasElement) => void;
let previewHandler: PreviewHandler | null = null;
/** Without a printer (or in the browser demo) receipts are shown on screen instead. */
export function setPreviewHandler(h: PreviewHandler | null) {
  previewHandler = h;
}

export async function printBlocks(
  cfg: PrinterConfig,
  blocks: Block[],
  opts: { dir: "rtl" | "ltr"; openDrawer?: boolean },
): Promise<void> {
  await document.fonts?.ready;
  const { canvas, mono } = renderBlocks(blocks, PAPER_DOTS[cfg.paper], opts.dir);
  if (cfg.target.kind === "none" || !isTauri()) {
    previewHandler?.(canvas);
    return;
  }
  const bytes = receiptBytes(mono, { cut: cfg.cut, drawer: Boolean(opts.openDrawer && cfg.drawer) });
  await invoke("printer_send", { target: cfg.target, data: Array.from(bytes) });
}

/** Opens the drawer without printing (e.g. cash in/out). */
export async function kickDrawer(cfg: PrinterConfig): Promise<void> {
  if (cfg.target.kind === "none" || !isTauri() || !cfg.drawer) return;
  await invoke("printer_send", { target: cfg.target, data: [0x1b, 0x40, 0x1b, 0x70, 0x00, 0x19, 0xfa] });
}
