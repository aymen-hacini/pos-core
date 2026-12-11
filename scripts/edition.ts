/**
 * Writes the Tauri config override and the icon source of every edition.
 *   node --experimental-strip-types scripts/edition.ts
 * Then build one edition with:
 *   VITE_EDITION=grocery npx tauri build --config src-tauri/editions/grocery.json
 * Icons: run scripts/edition-icons.cjs (renders the SVGs) and `npx tauri icon` per edition.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { appIdentifier, EDITIONS, EDITION_IDS } from "../src/core/editions.ts";

const REPO = "https://github.com/aymen-hacini/pos-core";
mkdirSync("src-tauri/editions", { recursive: true });
mkdirSync("src-tauri/icons/editions", { recursive: true });

for (const id of EDITION_IDS) {
  if (id === "all") continue;
  const e = EDITIONS[id];
  const dir = `icons/editions/${id}`;
  const conf = {
    productName: e.name.fr,
    mainBinaryName: `pos-${id}`,
    identifier: appIdentifier(id),
    app: { windows: [{ title: e.name.fr, width: 1366, height: 768, minWidth: 1024, minHeight: 640, maximized: true }] },
    bundle: { icon: [`${dir}/32x32.png`, `${dir}/128x128.png`, `${dir}/128x128@2x.png`, `${dir}/icon.ico`, `${dir}/icon.png`] },
    plugins: { updater: { endpoints: [`${REPO}/releases/latest/download/latest-${id}.json`] } },
  };
  writeFileSync(`src-tauri/editions/${id}.json`, JSON.stringify(conf, null, 2) + "\n");
  // 1024px icon source: rounded square in the edition colour, white line glyph.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 24 24">
<rect x="1" y="1" width="22" height="22" rx="5.5" fill="${e.color}"/>
<g transform="translate(4.2 4.2) scale(.65)" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="${e.glyph}"/></g>
</svg>`;
  writeFileSync(`src-tauri/icons/editions/${id}.svg`, svg);
}
console.log("editions written");
