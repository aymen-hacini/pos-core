import { createContext, useContext, useEffect, useRef } from "react";
import { hotkeyTarget, moveTo, navigate, rememberFocus, searchBox } from "./keynav";

/**
 * Keyboard shortcuts with layers. The screen is the bottom layer; each open modal adds
 * one. Only bindings on the top layer fire, so F12 on the checkout does nothing while
 * the payment dialog is open, and Escape closes only the top dialog.
 *
 * One listener serves the whole app. For each key it tries, in order: the bindings of the
 * top layer, a button on it with a matching `hotkey`, the keys that work everywhere,
 * then plain navigation (arrows, Enter, Tab) from keynav.ts.
 *
 * Digits are matched on the physical key (event.code), so Alt+1 works the same
 * on AZERTY keyboards, which are common in Algeria, where the 1 key types "&".
 * Letters fall back to the physical key when the keyboard is in Arabic.
 */
export interface Layer { el: HTMLElement | null }
export const LayerContext = createContext<Layer | null>(null);

const openLayers: Layer[] = [];
/** How many dialogs are open. */
export const topLayer = () => openLayers.length;
export const isTopLayer = (layer: Layer | null) => (openLayers.at(-1) ?? null) === layer;
/** The dialog on top, or the whole app. */
export const topScope = (): HTMLElement => openLayers.at(-1)?.el ?? document.getElementById("root") ?? document.body;

/** Called by Modal: registers a layer for as long as the modal is mounted. */
export function useLayer(): Layer {
  const me = useRef<Layer>({ el: null }).current;
  useEffect(() => {
    openLayers.push(me);
    return () => {
      openLayers.splice(openLayers.indexOf(me), 1);
    };
  }, [me]);
  return me;
}

export interface Binding {
  /** e.g. "F12", "Mod+Enter", "Alt+1", "/", "+", "Delete", "Escape". Several combos: "F2|/". "Char" is any typed character. */
  keys: string;
  /** Return false to pass the key on, as if this binding did not exist. */
  run: (e: KeyboardEvent) => unknown;
  /** Fire even when typing in a field. F-keys and Ctrl/Alt combos always do. */
  inInput?: boolean;
  enabled?: boolean;
  /** Works over any open dialog (help, command box). */
  anywhere?: boolean;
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
  if (key === "Char") return e.key.length === 1 && e.key !== " ";
  if (/^\d$/.test(key)) return e.code === `Digit${key}` || e.code === `Numpad${key}`;
  if (key === "+") return e.key === "+" || e.code === "NumpadAdd";
  if (key === "-") return e.key === "-" || e.code === "NumpadSubtract";
  if (e.key.toLowerCase() === key.toLowerCase()) return true;
  // Arabic layout: Alt+N types "ى", so letters are read from the physical key.
  return /^[a-z]$/i.test(key) && /[^\u0000-\u024f]/.test(e.key) && e.code === `Key${key.toUpperCase()}`;
}

export function matches(keys: string, e: KeyboardEvent): boolean {
  return keys.split("|").some((c) => matchOne(c, e));
}

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
}

interface Entry { layer: Layer | null; bindings: { current: Binding[] } }
const entries: Entry[] = [];

export function useHotkeys(bindings: Binding[]): void {
  const layer = useContext(LayerContext);
  const ref = useRef(bindings);
  ref.current = bindings;
  useEffect(() => {
    const entry: Entry = { layer, bindings: ref };
    entries.push(entry);
    return () => { entries.splice(entries.indexOf(entry), 1); };
  }, [layer]);
}

/** Keys that may be held down; holding Enter or F12 must not sell or pay twice. */
const REPEATS = /^(Arrow|Page|Delete$|\+$|-$|Add$|Subtract$)/;

function onKeyDown(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.isComposing) return;
  const target = e.target as HTMLElement | null;
  if (e.repeat && !REPEATS.test(e.key)) {
    if (e.key === "Enter" && target?.tagName !== "TEXTAREA") e.preventDefault();
    return;
  }
  const typing = isTyping(e);
  const strong = /^(F\d+|Insert|Escape)$/.test(e.key) || e.ctrlKey || e.metaKey || e.altKey;
  for (const { layer, bindings } of [...entries]) {
    for (const b of bindings.current) {
      if (b.enabled === false || !(b.anywhere || isTopLayer(layer)) || !matches(b.keys, e)) continue;
      if (typing && !b.inInput && !strong) continue;
      if (b.run(e) === false) continue;
      e.preventDefault();
      return;
    }
  }
  const scope = topScope();
  if (strong) {
    const button = hotkeyTarget(scope, (keys) => matches(keys, e));
    if (button) {
      e.preventDefault();
      button.click();
      return;
    }
  }
  if (matches("Mod+f|F2", e) || (!typing && matches("/", e))) {
    const box = searchBox(scope);
    if (box) { e.preventDefault(); moveTo(box); return; }
  }
  if (e.key === "Escape" && typing && openLayers.length === 0) return target!.blur();
  if (navigate(e, scope, openLayers.length > 0)) { e.preventDefault(); return; }
  // The web view's own keys (reload, find, print page, caret browsing) have no place in a till.
  if ("__TAURI_INTERNALS__" in window && matches("F3|F5|F7|Mod+f|Mod+p|Mod+r|Alt+ArrowLeft|Alt+ArrowRight", e)) e.preventDefault();
}

/** Called once by the app. */
export function installKeyboard(): () => void {
  const onFocus = (e: FocusEvent) => {
    const el = openLayers.at(-1)?.el;
    // The focus never slips behind an open dialog (a search box refocused while the receipt preview opens).
    if (el?.isConnected && !el.contains(e.target as Node)) return el.focus();
    rememberFocus(e.target as Element);
  };
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("focusin", onFocus);
  return () => {
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("focusin", onFocus);
  };
}

/** Shown in the cheat sheet (F1). Labels are i18n keys under shortcuts.*. */
export const SHORTCUT_SHEET: { group: string; items: { keys: string; label: string }[] }[] = [
  {
    group: "anywhere",
    items: [
      { keys: "Ctrl+K", label: "commands" },
      { keys: "↑ ↓ ← →", label: "move" },
      { keys: "Enter", label: "press" },
      { keys: "Esc", label: "close" },
      { keys: "Ctrl+1…9 Ctrl+0", label: "screens" },
      { keys: "Ctrl+PgUp Ctrl+PgDn", label: "nextScreen" },
      { keys: "Ctrl+F", label: "find" },
      { keys: "Alt+N", label: "addNew" },
      { keys: "Ctrl+P", label: "print" },
      { keys: "Ctrl+E", label: "excel" },
      { keys: "F1", label: "help" },
      { keys: "Ctrl+M", label: "sound" },
      { keys: "Ctrl+L", label: "lock" },
    ],
  },
  {
    group: "forms",
    items: [
      { keys: "Enter", label: "nextField" },
      { keys: "Ctrl+Enter", label: "saveNow" },
      { keys: "Space", label: "toggle" },
      { keys: "Tab", label: "tab" },
    ],
  },
  {
    group: "checkout",
    items: [
      { keys: "A…Z 0…9", label: "typeSearch" },
      { keys: "F2 /", label: "search" },
      { keys: "Enter", label: "addItem" },
      { keys: "PgUp PgDn", label: "category" },
      { keys: "Alt+↑ Alt+↓", label: "pickLine" },
      { keys: "+  −", label: "qty" },
      { keys: "Alt+E", label: "editLine" },
      { keys: "Delete", label: "removeLast" },
      { keys: "Ctrl+Delete", label: "clear" },
      { keys: "Alt+1…9", label: "pickStaff" },
      { keys: "F3", label: "customer" },
      { keys: "F4", label: "discount" },
      { keys: "Alt+B", label: "coupon" },
      { keys: "Alt+L", label: "points" },
      { keys: "F8", label: "hold" },
      { keys: "F9", label: "recall" },
      { keys: "F6", label: "newTab" },
      { keys: "F7", label: "nextTab" },
      { keys: "Alt+X", label: "closeTab" },
      { keys: "F10", label: "table" },
      { keys: "Alt+D", label: "quote" },
      { keys: "Alt+K", label: "kitchen" },
      { keys: "F12", label: "pay" },
      { keys: "Ctrl+P", label: "reprint" },
      { keys: "Alt+W", label: "whatsapp" },
    ],
  },
  {
    group: "payment",
    items: [
      { keys: "F5", label: "exact" },
      { keys: "F6 F7 F8", label: "quickCash" },
      { keys: "Alt+1 Alt+2 Alt+3", label: "method" },
      { keys: "Alt+A", label: "advance" },
      { keys: "Enter", label: "confirm" },
    ],
  },
  {
    group: "shift",
    items: [
      { keys: "Alt+I", label: "cashIn" },
      { keys: "Alt+O", label: "cashOut" },
      { keys: "Alt+F", label: "closeShift" },
    ],
  },
  {
    group: "sales",
    items: [
      { keys: "Alt+R", label: "refund" },
      { keys: "Alt+V", label: "void" },
      { keys: "Alt+G", label: "warranty" },
    ],
  },
  {
    group: "queue",
    items: [
      { keys: "F2", label: "queueAdd" },
      { keys: "Alt+1…9", label: "callNext" },
      { keys: "PgUp PgDn", label: "apptDay" },
      { keys: "T", label: "apptToday" },
      { keys: "N", label: "apptNew" },
    ],
  },
  { group: "kitchen", items: [{ keys: "1…9", label: "kitchenNext" }] },
  {
    group: "tables",
    items: [
      { keys: "1 2 3", label: "tableFilter" },
      { keys: "0", label: "tableAll" },
    ],
  },
];
