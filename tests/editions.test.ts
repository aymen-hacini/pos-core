import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { appIdentifier, editionAllows, EDITIONS, EDITION_IDS } from "../src/core/editions";
import { PRESETS } from "../src/core/presets";
import { registry } from "../src/modules";
import { fr } from "../src/i18n/fr";
import { ar } from "../src/i18n/ar";

const known = new Set(registry.all().map((m) => m.key));

describe("editions", () => {
  it("every preset turns on only modules that exist", () => {
    for (const p of Object.values(PRESETS)) for (const m of p.modules) expect(known, `${p.type}: ${m}`).toContain(m);
  });

  it("each edition ships the modules its preset turns on, and only known ones", () => {
    for (const id of EDITION_IDS) {
      const e = EDITIONS[id];
      if (e.modules !== "all") for (const m of e.modules) expect(known, `${id}: ${m}`).toContain(m);
      if (e.business) for (const m of PRESETS[e.business].modules) expect(editionAllows(e, m), `${id} misses ${m}`).toBe(true);
    }
  });

  it("has distinct app ids, a Tauri config, icons and names for every business", () => {
    expect(new Set(EDITION_IDS.map(appIdentifier)).size).toBe(EDITION_IDS.length);
    for (const id of EDITION_IDS.filter((i) => i !== "all")) {
      const conf = JSON.parse(readFileSync(`src-tauri/editions/${id}.json`, "utf8"));
      expect(conf.identifier).toBe(appIdentifier(id));
      expect(conf.plugins.updater.endpoints[0]).toMatch(new RegExp(`latest-${id}\\.json$`));
      for (const icon of conf.bundle.icon) expect(() => readFileSync(`src-tauri/${icon}`)).not.toThrow();
      const b = EDITIONS[id].business!;
      expect((fr.setup.types as Record<string, string>)[b]).toBeTruthy();
      expect((ar.setup.types as Record<string, string>)[b]).toBeTruthy();
    }
  });
});
