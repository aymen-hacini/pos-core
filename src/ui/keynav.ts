/**
 * Mouse-free navigation for every screen and dialog.
 *
 * Arrow keys move the focus to the nearest control in that direction, by position on
 * screen, so right-to-left needs no special case. Enter goes to the next field of a form
 * and, after the last one, presses its main button. Nothing here knows about a
 * particular screen: a new screen works as soon as it uses real buttons and fields
 * (and `rowProps` for clickable table rows).
 */
export type Dir = "left" | "right" | "up" | "down";
export interface Box { left: number; right: number; top: number; bottom: number }

const ARROWS: Record<string, Dir> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

const contains = (a: Box, b: Box) => a.left <= b.left && a.right >= b.right && a.top <= b.top && a.bottom >= b.bottom;
/** Distance between two ranges; 0 when they overlap. */
const gap = (a1: number, a2: number, b1: number, b2: number) => Math.max(0, b1 - a2, a1 - b2);

/** Index of the best box to move to from `cur`, or -1. Pure geometry, so it can be tested without a browser. */
export function pickNext(dir: Dir, cur: Box, boxes: Box[]): number {
  const flip = dir === "left" || dir === "up";
  const vertical = dir === "up" || dir === "down";
  // Every direction is worked out as "forward along the main axis".
  const main = (b: Box): [number, number] => {
    const [s, e] = vertical ? [b.top, b.bottom] : [b.left, b.right];
    return flip ? [-e, -s] : [s, e];
  };
  const [cs, ce] = main(cur);
  let best = -1;
  let bestScore = Infinity;
  boxes.forEach((b, i) => {
    if (b === cur) return;
    const [s, e] = main(b);
    let score: number;
    if (contains(cur, b)) {
      // The buttons inside a table row: sideways enters the row, up and down skip to other rows.
      if (vertical) return;
      score = s - cs;
    } else if (contains(b, cur)) {
      return;
    } else {
      // A little overlap is allowed: rings and badges make neighbours touch.
      const slack = Math.min(8, (ce - cs) / 3, (e - s) / 3);
      if (s < ce - slack) return;
      const cross = vertical ? gap(cur.left, cur.right, b.left, b.right) : gap(cur.top, cur.bottom, b.top, b.bottom);
      const middle = vertical ? Math.abs((b.left + b.right - cur.left - cur.right) / 2) : Math.abs((b.top + b.bottom - cur.top - cur.bottom) / 2);
      // Sideways stays on its line when it can; up and down go to the next line first.
      score = Math.max(0, s - ce) + cross * (vertical ? 2 : 4) + middle * 0.1;
    }
    if (score < bestScore) { bestScore = score; best = i; }
  });
  return best;
}

// ---- DOM side ----------------------------------------------------------------

const FOCUSABLE = "button, a[href], input, select, textarea, summary, [tabindex]";
const FIELD = "input:not([type=checkbox]):not([type=radio]):not([type=file]), select, textarea";

export const isField = (el: Element | null): el is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement => !!el && el.matches(FIELD);

function usable(el: HTMLElement): boolean {
  if (el.tabIndex < 0 || el.matches(":disabled")) return false;
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return false;
  return el.checkVisibility?.({ checkVisibilityCSS: true, visibilityProperty: true } as CheckVisibilityOptions) ?? true;
}

export function focusables(scope: ParentNode): HTMLElement[] {
  return [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(usable);
}

/** Scroll containers around an element, innermost first. */
function scrollers(el: HTMLElement, cache: Map<HTMLElement, HTMLElement[]>): HTMLElement[] {
  const p = el.parentElement;
  if (!p) return [];
  const known = cache.get(p);
  if (known) return known;
  const up = scrollers(p, cache);
  const cs = getComputedStyle(p);
  const scrolls = (/(auto|scroll)/.test(cs.overflowY) && p.scrollHeight > p.clientHeight + 1) || (/(auto|scroll)/.test(cs.overflowX) && p.scrollWidth > p.clientWidth + 1);
  const list = scrolls ? [p, ...up] : up;
  cache.set(p, list);
  return list;
}

export function moveTo(el: HTMLElement): void {
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
  // Like Tab does: typing replaces what was there.
  if (el instanceof HTMLInputElement && isField(el)) el.select();
}

/** Where the focus was last, for when the focused button disappears (a paid ticket, a deleted row). */
let last: { box: Box; area: Element | null } | null = null;
const areaOf = (el: Element) => el.closest("[role=dialog], [data-screen]");
export function rememberFocus(el: Element | null): void {
  if (el instanceof HTMLElement && el !== document.body) last = { box: el.getBoundingClientRect(), area: areaOf(el) };
}

function currentIn(scope: HTMLElement): HTMLElement | null {
  const a = document.activeElement as HTMLElement | null;
  return a && a !== document.body && a !== scope && scope.contains(a) ? a : null;
}

/** First control of a dialog or of the page (not the menu, not the dialog's close button). */
export function firstIn(scope: HTMLElement): HTMLElement | undefined {
  const page = scope.querySelector<HTMLElement>("[data-screen]") ?? scope;
  return focusables(page).find((e) => !e.hasAttribute("data-close")) ?? focusables(scope)[0];
}

function step(dir: Dir, scope: HTMLElement): boolean {
  const all = focusables(scope);
  const cur = currentIn(scope);
  if (!cur) {
    let to = firstIn(scope);
    if (last?.area?.isConnected && scope.contains(last.area)) {
      const { box, area } = last;
      const near = all.filter((e) => area!.contains(e) && !e.hasAttribute("data-close")).map((e) => {
        const r = e.getBoundingClientRect();
        return { e, d: gap(r.left, r.right, box.left, box.right) + gap(r.top, r.bottom, box.top, box.bottom) + Math.abs(r.left - box.left) * 0.01 };
      }).sort((a, b) => a.d - b.d)[0];
      to = near?.e ?? to;
    }
    if (to) moveTo(to);
    return !!to;
  }
  const from = cur.getBoundingClientRect();
  const cache = new Map<HTMLElement, HTMLElement[]>();
  const mine = scrollers(cur, cache);
  const others = all.filter((e) => e !== cur).map((e) => ({ e, r: e.getBoundingClientRect(), sc: scrollers(e, cache) })).filter(({ r, sc }) =>
    // Scrolled out of sight counts only inside the list the focus is already in.
    sc.every((s) => {
      if (mine.includes(s)) return true;
      const v = s.getBoundingClientRect();
      return r.bottom > v.top + 2 && r.top < v.bottom - 2 && r.right > v.left + 2 && r.left < v.right - 2;
    }),
  );
  // Up and down stay in the menu or in the page; sideways goes from one to the other.
  const menu = cur.closest("nav");
  const reach = dir === "up" || dir === "down" ? others.filter((o) => o.e.closest("nav") === menu) : others;
  // They also finish the list they are in before leaving it.
  const levels = dir === "up" || dir === "down" ? [...mine, null] : [null];
  for (const level of levels) {
    const group = level ? reach.filter((o) => level.contains(o.e)) : reach;
    const i = pickNext(dir, from, group.map((o) => o.r));
    if (i >= 0) { moveTo(group[i]!.e); return true; }
    if (level && scrollBy(level, dir === "down" ? 90 : -90)) return true;
  }
  return false;
}

function scrollBy(el: HTMLElement, dy: number): boolean {
  const before = el.scrollTop;
  el.scrollTop += dy;
  return Math.abs(el.scrollTop - before) > 1;
}

/** Biggest scrolling area of a dialog or page, for text with nothing to focus. */
function mainScroller(scope: HTMLElement): HTMLElement | undefined {
  return [scope, ...scope.querySelectorAll<HTMLElement>("*")]
    .filter((e) => e.scrollHeight > e.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(e).overflowY))
    .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
}

/** In a text field, left and right belong to the text until its end is reached. */
function leavesText(el: Element, dir: Dir): boolean {
  if (el instanceof HTMLTextAreaElement) {
    if (el.selectionStart !== el.selectionEnd) return false;
    if (dir === "up" || dir === "left") return el.selectionStart === 0;
    return el.selectionEnd === el.value.length;
  }
  if (!(el instanceof HTMLInputElement) || !isField(el) || dir === "up" || dir === "down") return true;
  if (!el.value) return true;
  const { selectionStart: s, selectionEnd: e } = el;
  // Dates, times and numbers have no caret: digits fill them in, Space opens the calendar, arrows go on.
  if (s === null) return true;
  if (s !== e) return false;
  const start = (dir === "left") === (getComputedStyle(el).direction === "ltr");
  return start ? s === 0 : e === el.value.length;
}

const mainButton = (scope: ParentNode) => [...scope.querySelectorAll<HTMLButtonElement>("button[data-primary]")].filter((b) => usable(b)).at(-1);

/** Enter in a field: next field of the same form, or its main button after the last one. */
function enterField(el: HTMLElement, scope: HTMLElement, dialog: boolean): boolean {
  if (el instanceof HTMLTextAreaElement) return false;
  // Real <form>s submit by themselves.
  if ((el as HTMLInputElement).form) return false;
  if (el.hasAttribute("data-search")) {
    const all = focusables(scope);
    const to = all.slice(all.indexOf(el) + 1).find((e) => e.hasAttribute("data-row")) ?? (dialog ? all[all.indexOf(el) + 1] : undefined);
    if (to) moveTo(to);
    return true;
  }
  const area = dialog ? scope : el.closest<HTMLElement>("section") ?? el.closest<HTMLElement>("[data-screen]") ?? scope;
  const all = focusables(area);
  const next = all.slice(all.indexOf(el) + 1).find((e) => isField(e));
  if (next) { moveTo(next); return true; }
  // A scanner ends every code with Enter: that must not save the form.
  if (el.hasAttribute("data-scan")) return true;
  // A filter above a list has no main button to press: "New" is not what Enter meant there.
  const main = dialog || !area.hasAttribute("data-screen") ? mainButton(area) : undefined;
  if (main) { main.click(); return true; }
  const after = all[all.indexOf(el) + 1];
  // Something is still missing: never land on Cancel, where one more Enter would lose the form.
  if (after && (!dialog || after.closest("[data-body]"))) moveTo(after);
  return true;
}

function showPicker(el: HTMLElement): boolean {
  try { (el as HTMLInputElement).showPicker(); return true; } catch { return false; }
}

/** Everything the shortcut layer did not claim. Returns true when the key was used. */
export function navigate(e: KeyboardEvent, scope: HTMLElement, dialog: boolean): boolean {
  const el = currentIn(scope);
  const dir = ARROWS[e.key];
  if (dir && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
    if (el && !leavesText(el, dir)) return false;
    if (step(dir, scope)) return true;
    const s = dir === "up" || dir === "down" ? mainScroller(scope) : undefined;
    return !!s && scrollBy(s, dir === "down" ? 90 : -90);
  }
  if ((e.key === "PageDown" || e.key === "PageUp") && !e.ctrlKey && !e.altKey) {
    const s = (el && scrollers(el, new Map())[0]) ?? mainScroller(scope);
    return !!s && scrollBy(s, (e.key === "PageDown" ? 0.85 : -0.85) * s.clientHeight);
  }
  if (e.key === "Tab" && dialog && !e.ctrlKey && !e.altKey) {
    // Tab stays inside the open dialog.
    const all = focusables(scope);
    const i = el ? all.indexOf(el) : -1;
    const to = e.shiftKey ? (i <= 0 ? all.at(-1) : undefined) : i === -1 || i === all.length - 1 ? all[0] : undefined;
    if (to) moveTo(to);
    return !!to;
  }
  if (dialog && (((e.ctrlKey || e.metaKey) && (e.key === "Enter" || e.key.toLowerCase() === "s")))) {
    mainButton(scope)?.click();
    return true;
  }
  if (!el) return false;
  if ((e.key === " " || (e.altKey && e.key === "ArrowDown")) && (el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && /^(date|time|month)$/.test(el.type)))) return showPicker(el);
  if ((e.key === "Enter" || e.key === " ") && el.hasAttribute("data-row")) { el.click(); return true; }
  if (e.key === "Enter" && !e.ctrlKey && !e.altKey && !e.metaKey) {
    if (el.matches("input[type=checkbox], input[type=radio]")) { el.click(); return true; }
    if (isField(el)) return enterField(el, scope, dialog);
  }
  return false;
}

/** The button of this scope that carries a `hotkey`, if one matches. */
export function hotkeyTarget(scope: HTMLElement, matches: (keys: string) => boolean): HTMLButtonElement | undefined {
  return [...scope.querySelectorAll<HTMLButtonElement>("[data-hotkey]")].find((b) => matches(b.dataset.hotkey!) && usable(b));
}

export function searchBox(scope: HTMLElement): HTMLInputElement | undefined {
  return [...scope.querySelectorAll<HTMLInputElement>("[data-search]")].find(usable);
}

export interface Command { label: string; context: string; keys: string; el: HTMLElement }

/** Every button and field of the open screen or dialog by name, for the command box. */
export function commandsIn(scope: HTMLElement): Command[] {
  const text = (n: Element) => {
    const c = n.cloneNode(true) as Element;
    c.querySelectorAll("kbd, svg").forEach((x) => x.remove());
    return (c.textContent ?? "").replace(/\s+/g, " ").trim();
  };
  const out: Command[] = [];
  for (const el of focusables(scope)) {
    // Products have the search box; the menu is listed by the command box itself.
    if (el.hasAttribute("data-tile") || el.hasAttribute("data-close") || el.closest("nav")) continue;
    const field = isField(el) || el instanceof HTMLInputElement;
    const label = field
      ? text(el.closest("label")?.querySelector("span") ?? document.createElement("i")) || (el as HTMLInputElement).placeholder || ""
      : /[\p{L}\p{N}]/u.test(text(el)) ? text(el) : el.getAttribute("aria-label") || el.title || text(el);
    if (!label.trim()) continue;
    const row = el.closest("tr, li");
    const context = row && row !== el ? text(row.querySelector("td, b, .font-bold, .font-semibold") ?? row).slice(0, 40) : "";
    out.push({ label: label.slice(0, 80), context: context === label ? "" : context, keys: (el.dataset.hotkey ?? "").split("|")[0]!, el });
  }
  return out;
}
