import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ar } from "../src/i18n/ar";
import { fr } from "../src/i18n/fr";

type Tree = { [k: string]: string | Tree };
const flat = (t: Tree, at = ""): Map<string, string> => new Map(Object.entries(t).flatMap(([k, v]) => (typeof v === "string" ? [[at + k, v] as [string, string]] : [...flat(v, `${at}${k}.`)])));
const base = (k: string) => k.replace(/_(zero|one|two|few|many|other)$/, "");
const AR = flat(ar as unknown as Tree), FR = flat(fr as unknown as Tree);
const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : /\.tsx?$/.test(f) ? [join(d, f)] : []));
const code = files("src").filter((f) => !f.includes("i18n")).map((f) => readFileSync(f, "utf8")).join("\n");

describe("texts", () => {
  it("exist in both languages, with the same blanks to fill", () => {
    const a = new Set([...AR.keys()].map(base)), f = new Set([...FR.keys()].map(base));
    expect([...f].filter((k) => !a.has(k))).toEqual([]);
    expect([...a].filter((k) => !f.has(k))).toEqual([]);
    const blanks = (s: string) => [...new Set(s.match(/\{\{\w+\}\}/g) ?? [])].sort().join();
    // One and two are often written as words, without the number.
    expect([...FR].filter(([k, v]) => AR.has(k) && !/_(zero|one|two)$/.test(k) && blanks(v) !== blanks(AR.get(k)!)).map(([k]) => k)).toEqual([]);
  });

  it("are there for every key the screens ask for", () => {
    const known = new Set([...FR.keys()].map(base));
    const asked = [...code.matchAll(/\bt\("([a-zA-Z_]+(?:\.[a-zA-Z0-9_]+)+)"/g)].map((m) => m[1]!);
    expect([...new Set(asked)].filter((k) => !known.has(k))).toEqual([]);
  });

  it("explain every error the app can raise", () => {
    const codes = [...code.matchAll(/new PosError\("([a-z_]+)"|assert\([^;\n]*?, "([a-z]+_[a-z_]+)"[,)]/g)].map((m) => (m[1] ?? m[2])!);
    // These mean a mistake in the app itself, not something the person at the till did.
    const internal = ["already_set_up", "invalid_refund_total", "line_not_in_sale", "no_local_device", "tendered_cash_only", "unknown_business_type"];
    expect([...new Set(codes)].filter((c) => !FR.has(`errors.${c}`) && !internal.includes(c)).sort()).toEqual([]);
  });

  it("name every action of the audit log", () => {
    const actions = [...code.matchAll(/action: "([a-z_]+)\.([a-z_]+)", entity/g)].map((m) => `audit.actions.${m[1]}_${m[2]}`);
    expect([...new Set(actions)].filter((k) => !FR.has(k))).toEqual([]);
  });
});
