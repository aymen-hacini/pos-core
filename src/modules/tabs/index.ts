/**
 * Checkout tabs: several open carts on one till, so a grocery or a fast food
 * can serve 2 or 3 customers at once and switch in one tap. A café uses the
 * same tabs for its tables (each table's order is a tab).
 *
 * The carts live on the device (localStorage, like the single cart before) and
 * never touch the sale tables until paid, so this module has no migrations.
 * The functions below are pure, so the UI and the tests share them.
 */
import type { ModuleManifest } from "../../core/modules";

export const TABS_KEY = "tabs";

export const tabsModule: ModuleManifest = {
  key: TABS_KEY,
  migrations: [],
};

/** Enough for a busy counter or a small café floor. */
export const MAX_TABS = 12;

export interface TabState<C> {
  tabs: C[];
  active: number;
}

export function activeTab<C>(s: TabState<C>): C {
  return s.tabs[Math.min(s.active, s.tabs.length - 1)]!;
}

export function updateActive<C>(s: TabState<C>, fn: (c: C) => C): TabState<C> {
  return { ...s, tabs: s.tabs.map((c, i) => (i === s.active ? fn(c) : c)) };
}

/** Opens a new tab and switches to it. Returns the same state when full. */
export function openTab<C>(s: TabState<C>, cart: C): TabState<C> {
  if (s.tabs.length >= MAX_TABS) return s;
  return { tabs: [...s.tabs, cart], active: s.tabs.length };
}

export function switchTab<C>(s: TabState<C>, index: number): TabState<C> {
  if (index < 0 || index >= s.tabs.length) return s;
  return { ...s, active: index };
}

/** Next tab, wrapping around (F7). */
export function cycleTab<C>(s: TabState<C>, step = 1): TabState<C> {
  const n = s.tabs.length;
  return { ...s, active: (((s.active + step) % n) + n) % n };
}

/** Closes a tab. The last tab is never removed: it is replaced by `empty`. */
export function closeTab<C>(s: TabState<C>, index: number, empty: C): TabState<C> {
  if (s.tabs.length <= 1) return { tabs: [empty], active: 0 };
  const tabs = s.tabs.filter((_, i) => i !== index);
  const active = index < s.active ? s.active - 1 : Math.min(s.active, tabs.length - 1);
  return { tabs, active };
}

/**
 * After a sale: the paid tab closes when other customers are waiting, or is
 * emptied when it was the only one.
 */
export function finishTab<C>(s: TabState<C>, empty: C): TabState<C> {
  return closeTab(s, s.active, empty);
}
