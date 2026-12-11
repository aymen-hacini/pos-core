import { createContext, useContext, useEffect, useRef } from "react";

/**
 * Keyboard shortcuts with layers. The screen is layer 0; each open modal adds
 * a layer. Only bindings on the top layer fire, so F12 on the checkout does
 * nothing while the payment dialog is open, and Escape closes only the top
 * dialog.
 *
 * Digits are matched on the physical key (event.code), so Alt+1 works the same
 * on AZERTY keyboards, which are common in Algeria, where the 1 key types "&".
 */
export const LayerContext = createContext(0);

const openLayers: symbol[] = [];
export const topLayer = () => openLayers.length;

/**
 * Called by Modal: registers a layer for as long as the modal is mounted. Returns its nesting depth,
 * and isTop(), true when it is the most recently opened layer, even if it was opened as a sibling
 * (the print preview opens over whichever modal printed).
 */
export function useLayer(): { depth: number; isTop: () => boolean } {
  const depth = useContext(LayerContext) + 1;
  const me = useRef(Symbol("layer")).current;
  useEffect(() => {
    openLayers.push(me);
    return () => {
      openLayers.splice(openLayers.indexOf(me), 1);
    };
  }, [me]);
  return { depth, isTop: () => openLayers[openLayers.length - 1] === me };
}

export interface Binding {
  /** e.g. "F12", "Mod+Enter", "Alt+1", "/", "+", "Delete", "Escape". Several combos: "F2|/". */
  keys: string;
  run: (e: KeyboardEvent) => void;
  /** Fire even when typing in a field. F-keys and Ctrl/Alt combos always do. */
  inInput?: boolean;
  enabled?: boolean;
}

function matchOne(combo: string, e: KeyboardEvent): boolean {
  const parts = combo.split("+").filter(Boolean);
  // "+" itself: "Shift?" cannot be known, so "+" alone means the plus key.
  const key = combo.endsWith("++") || combo === "+" ? "+" : parts[parts.length - 1]!;
  const mods = new Set(parts.slice(0, combo === "+" ? 0 : -1).map((m) => m.toLowerCase()));
  const wantCtrl = mods.has("mod") || mods.has("ctrl");
  if (wantCtrl !== (e.ctrlKey || e.metaKey)) return false;
  if (mods.has("alt") !== e.altKey) return false;
  if (mods.has("shift") && !e.shiftKey) return false;
  if (/^\d$/.test(key)) return e.code === `Digit${key}` || e.code === `Numpad${key}`;
  if (key === "+") return e.key === "+" || e.code === "NumpadAdd";
  if (key === "-") return e.key === "-" || e.code === "NumpadSubtract";
  return e.key.toLowerCase() === key.toLowerCase();
}

export function matches(keys: string, e: KeyboardEvent): boolean {
  return keys.split("|").some((c) => matchOne(c, e));
}

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
}

export function useHotkeys(bindings: Binding[]): void {
  const layer = useContext(LayerContext);
  const ref = useRef(bindings);
  ref.current = bindings;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (layer !== topLayer() || e.defaultPrevented) return;
      for (const b of ref.current) {
        if (b.enabled === false || !matches(b.keys, e)) continue;
        const strong = /^F\d+$/.test(e.key) || e.ctrlKey || e.metaKey || e.altKey || e.key === "Escape";
        if (isTyping(e) && !b.inInput && !strong) continue;
        e.preventDefault();
        b.run(e);
        return;
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [layer]);
}

/** Shown in the cheat sheet (F1). Labels are i18n keys under shortcuts.*. */
export const SHORTCUT_SHEET: { group: string; items: { keys: string; label: string }[] }[] = [
  {
    group: "checkout",
    items: [
      { keys: "F2 /", label: "search" },
      { keys: "↑ ↓ ← →", label: "moveTiles" },
      { keys: "Enter", label: "addItem" },
      { keys: "Alt+1…9", label: "pickStaff" },
      { keys: "+  −", label: "qty" },
      { keys: "Delete", label: "removeLast" },
      { keys: "F3", label: "customer" },
      { keys: "F4", label: "discount" },
      { keys: "F8", label: "hold" },
      { keys: "F9", label: "recall" },
      { keys: "F6", label: "newTab" },
      { keys: "F7", label: "nextTab" },
      { keys: "F10", label: "table" },
      { keys: "Alt+D", label: "quote" },
      { keys: "Alt+K", label: "kitchen" },
      { keys: "F12", label: "pay" },
    ],
  },
  {
    group: "payment",
    items: [
      { keys: "F5", label: "exact" },
      { keys: "F6 F7 F8", label: "quickCash" },
      { keys: "Alt+1 Alt+2 Alt+3", label: "method" },
      { keys: "Enter", label: "confirm" },
      { keys: "Esc", label: "close" },
    ],
  },
  {
    group: "queue",
    items: [
      { keys: "F2", label: "queueAdd" },
      { keys: "← →", label: "apptDay" },
      { keys: "T", label: "apptToday" },
      { keys: "N", label: "apptNew" },
    ],
  },
  {
    group: "tables",
    items: [
      { keys: "1 2 3", label: "tableFilter" },
      { keys: "0", label: "tableAll" },
    ],
  },
  {
    group: "anywhere",
    items: [
      { keys: "Ctrl+1…9", label: "screens" },
      { keys: "F1", label: "help" },
      { keys: "Ctrl+M", label: "sound" },
      { keys: "Ctrl+L", label: "lock" },
    ],
  },
];
