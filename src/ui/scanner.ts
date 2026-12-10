import { useContext, useEffect, useRef } from "react";
import { normalizeBarcode } from "../modules/barcode";
import { LayerContext, topLayer } from "./shortcuts";

/**
 * USB and Bluetooth barcode scanners act as a keyboard: they type the code very
 * fast and end with Enter. This picks that up anywhere on the screen, except
 * while the cashier is typing in a field, and only on the top layer (a scan
 * behind an open dialog does nothing).
 *
 * Inside a field, the scanner just types into it, which is what a barcode
 * field or the search box wants.
 */
export function useScanner(onScan: (code: string) => void, enabled = true) {
  const layer = useContext(LayerContext);
  const buf = useRef({ text: "", last: 0 });
  const cb = useRef(onScan);
  cb.current = onScan;
  useEffect(() => {
    if (!enabled) return;
    const h = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT") return;
      if (layer !== topLayer() || e.ctrlKey || e.altKey || e.metaKey) return;
      const now = Date.now();
      if (now - buf.current.last > 60) buf.current.text = "";
      buf.current.last = now;
      if (e.key === "Enter") {
        const code = normalizeBarcode(buf.current.text);
        buf.current.text = "";
        if (code.length >= 4) {
          e.preventDefault();
          e.stopImmediatePropagation();
          cb.current(code);
        }
      } else if (e.key.length === 1) {
        buf.current.text += e.key;
      }
    };
    // Capture phase, so a scan's Enter never presses a focused button.
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [layer, enabled]);
}


/** Listens for scans from inside a Modal, so it lives on that Modal's layer. */
export function ScanListener({ onScan }: { onScan: (code: string) => void }) {
  useScanner(onScan);
  return null;
}
