/**
 * ESC/POS byte builder for generic 58/80 mm thermal printers (Xprinter, HPRT,
 * Epson clones). Most cheap printers have no Arabic code page, so the whole
 * receipt is rendered to a 1-bit image and sent with GS v 0 (raster bit image),
 * which every one of them supports.
 */
export const PAPER_DOTS = { 58: 384, 80: 576 } as const;
export type PaperWidth = keyof typeof PAPER_DOTS;

/** A 1-bit image: width is a multiple of 8, data is packed rows, 1 = black. */
export interface MonoBitmap {
  width: number;
  height: number;
  data: Uint8Array;
}

const ESC = 0x1b;
const GS = 0x1d;

export const cmd = {
  init: () => [ESC, 0x40],
  feed: (lines: number) => [ESC, 0x64, Math.max(0, Math.min(255, lines))],
  /** Feed to the cutter and partial cut. Printers without a cutter ignore it. */
  cut: () => [GS, 0x56, 0x42, 0x00],
  /** Pulse drawer pin 2 (the usual RJ11 drawer port on the printer). */
  drawerKick: () => [ESC, 0x70, 0x00, 0x19, 0xfa],
};

/** Converts 8-bit grayscale (0 = black, 255 = white) to packed 1-bit with a fixed threshold. */
export function toMono(gray: Uint8Array | Uint8ClampedArray, width: number, height: number, threshold = 160): MonoBitmap {
  const outWidth = Math.ceil(width / 8) * 8;
  const rowBytes = outWidth / 8;
  const data = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (gray[y * width + x]! < threshold) data[y * rowBytes + (x >> 3)]! |= 0x80 >> (x & 7);
    }
  }
  return { width: outWidth, height, data };
}

/**
 * GS v 0 raster, split into bands so printers with small buffers do not
 * choke on a long receipt.
 */
export function raster(img: MonoBitmap, bandHeight = 256): number[] {
  const rowBytes = img.width / 8;
  const out: number[] = [];
  for (let y0 = 0; y0 < img.height; y0 += bandHeight) {
    const h = Math.min(bandHeight, img.height - y0);
    out.push(GS, 0x76, 0x30, 0x00, rowBytes & 0xff, rowBytes >> 8, h & 0xff, h >> 8);
    const start = y0 * rowBytes;
    for (let i = start; i < start + h * rowBytes; i++) out.push(img.data[i]!);
  }
  return out;
}

export function receiptBytes(img: MonoBitmap, opts: { cut: boolean; drawer: boolean; feedLines?: number }): Uint8Array {
  const bytes = [...cmd.init()];
  if (opts.drawer) bytes.push(...cmd.drawerKick());
  bytes.push(...raster(img), ...cmd.feed(opts.feedLines ?? 4));
  if (opts.cut) bytes.push(...cmd.cut());
  return Uint8Array.from(bytes);
}
