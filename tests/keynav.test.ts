import { describe, expect, it } from "vitest";
import { ar } from "../src/i18n/ar";
import { fr } from "../src/i18n/fr";
import { pickNext, type Box } from "../src/ui/keynav";
import { matches, SHORTCUT_SHEET } from "../src/ui/shortcuts";

const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, right: left + width, bottom: top + height });
const key = (init: Partial<KeyboardEvent>) => ({ key: "", code: "", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...init }) as KeyboardEvent;

describe("arrow navigation", () => {
  const grid = [box(0, 0, 100, 50), box(110, 0, 100, 50), box(220, 0, 100, 50), box(0, 60, 100, 50), box(110, 60, 100, 50)];

  it("moves to the neighbour on each side and stops at the edge", () => {
    expect(pickNext("right", grid[0]!, grid.slice(1)) + 1).toBe(1);
    expect(pickNext("down", grid[1]!, grid)).toBe(4);
    expect(pickNext("up", grid[4]!, grid)).toBe(1);
    expect(pickNext("left", grid[2]!, grid)).toBe(1);
    expect(pickNext("left", grid[0]!, grid)).toBe(-1);
  });

  it("goes down to the next line even when nothing is straight below", () => {
    expect(pickNext("down", grid[2]!, grid)).toBe(4);
  });

  it("enters a table row sideways and goes from row to row up and down", () => {
    const row1 = box(0, 0, 500, 40), row2 = box(0, 40, 500, 40), inner = box(400, 5, 60, 30);
    expect(pickNext("down", row1, [inner, row2])).toBe(1);
    expect(pickNext("right", row1, [inner, row2])).toBe(0);
    expect(pickNext("down", inner, [row1, row2])).toBe(1);
  });
});

describe("shortcuts", () => {
  it("read letters from the physical key on an Arabic keyboard", () => {
    expect(matches("Mod+k", key({ key: "ن", code: "KeyK", ctrlKey: true }))).toBe(true);
    expect(matches("Alt+N|Insert", key({ key: "ى", code: "KeyN", altKey: true }))).toBe(true);
    expect(matches("Mod+k", key({ key: "ن", code: "KeyK" }))).toBe(false);
    // AZERTY: the key that types "a" sits where QWERTY has Q.
    expect(matches("Alt+A", key({ key: "a", code: "KeyQ", altKey: true }))).toBe(true);
    expect(matches("Alt+Q", key({ key: "a", code: "KeyQ", altKey: true }))).toBe(false);
  });

  it("all have a name in both languages", () => {
    for (const g of SHORTCUT_SHEET) for (const lang of [fr, ar]) {
      expect(lang.shortcuts.groups).toHaveProperty(g.group);
      for (const i of g.items) expect(lang.shortcuts.items).toHaveProperty(i.label);
    }
  });
});
