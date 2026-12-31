import { isolateNumbers } from "../core/bidi";
import type { Block } from "./receipt";
import { toMono, type MonoBitmap } from "./escpos";

/**
 * Draws receipt blocks on a canvas. The browser engine (WebView2) shapes and
 * orders Arabic correctly, which cheap printers cannot do themselves.
 */
const SIZES = { s: 20, m: 24, l: 30, xl: 38 } as const;
const FONT = `"Cairo", "Noto Sans Arabic", "Segoe UI", Tahoma, sans-serif`;
const PAD = 4;

const RTL_CHARS = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
export const isRtl = (s: string) => RTL_CHARS.test(s);

export function renderBlocks(blocks: Block[], width: number, baseDir: "rtl" | "ltr"): { canvas: HTMLCanvasElement; mono: MonoBitmap } {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const inner = width - PAD * 2;

  // First pass: wrap text and compute height.
  type Line = { draw: (y: number) => void; h: number };
  const lines: Line[] = [];
  const font = (size: number, bold?: boolean) => `${bold ? "700" : "400"} ${size}px ${FONT}`;
  const wrap = (text: string, size: number, bold: boolean | undefined, max: number): string[] => {
    ctx.font = font(size, bold);
    // Not on no-break spaces: they hold the thousands of an amount together.
    const words = text.split(/[^\S\u00a0]+/);
    const out: string[] = [];
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(next).width <= max || !cur) cur = next;
      else { out.push(cur); cur = w; }
    }
    if (cur) out.push(cur);
    return out.length ? out : [""];
  };
  const rtlBase = baseDir === "rtl";
  // "start" follows the receipt language; Arabic text inside an LTR receipt still renders right-to-left.
  const xFor = (align: "start" | "center" | "end") =>
    align === "center" ? width / 2 : (align === "start") === rtlBase ? width - PAD : PAD;
  const textAlignFor = (align: "start" | "center" | "end"): CanvasTextAlign =>
    align === "center" ? "center" : (align === "start") === rtlBase ? "right" : "left";

  for (const b of blocks) {
    if (b.type === "space") { lines.push({ h: b.px, draw: () => {} }); continue; }
    if (b.type === "divider") {
      lines.push({
        h: 14,
        draw: (y) => {
          ctx.beginPath();
          ctx.setLineDash(b.style === "dashed" ? [6, 4] : []);
          ctx.lineWidth = 2;
          ctx.moveTo(PAD, y + 7);
          ctx.lineTo(width - PAD, y + 7);
          ctx.stroke();
          ctx.setLineDash([]);
        },
      });
      continue;
    }
    if (b.type === "text") {
      const size = SIZES[b.size ?? "m"];
      for (const t of wrap(b.text, size, b.bold, inner)) {
        const align = b.align ?? "start";
        lines.push({
          h: Math.round(size * 1.45),
          draw: (y) => {
            ctx.font = font(size, b.bold);
            ctx.direction = isRtl(t) ? "rtl" : "ltr";
            ctx.textAlign = textAlignFor(align);
            ctx.fillText(isolateNumbers(t), xFor(align), y + size * 1.1);
          },
        });
      }
      continue;
    }
    // row: label on the start side, amount on the end side
    const size = SIZES[b.size ?? "m"];
    ctx.font = font(size, b.bold);
    const rightW = ctx.measureText(b.right).width;
    const leftLines = wrap(b.left, size, b.bold, Math.max(40, inner - rightW - 12));
    leftLines.forEach((t, i) => {
      lines.push({
        h: Math.round(size * 1.45),
        draw: (y) => {
          ctx.font = font(size, b.bold);
          ctx.direction = isRtl(t) ? "rtl" : "ltr";
          ctx.textAlign = textAlignFor("start");
          ctx.fillText(isolateNumbers(t), xFor("start"), y + size * 1.1);
          if (i === 0) {
            ctx.direction = "ltr";
            ctx.textAlign = textAlignFor("end");
            ctx.fillText(isolateNumbers(b.right), xFor("end"), y + size * 1.1);
          }
        },
      });
    });
  }

  const height = Math.max(1, lines.reduce((s, l) => s + l.h, 0) + PAD * 2);
  canvas.width = width;
  canvas.height = height;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#000";
  ctx.strokeStyle = "#000";
  ctx.textBaseline = "alphabetic";
  let y = PAD;
  for (const l of lines) { l.draw(y); y += l.h; }

  const rgba = ctx.getImageData(0, 0, width, height).data;
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (rgba[i * 4]! * 299 + rgba[i * 4 + 1]! * 587 + rgba[i * 4 + 2]! * 114) / 1000;
  }
  return { canvas, mono: toMono(gray, width, height) };
}
