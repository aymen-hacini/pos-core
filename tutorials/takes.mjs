/**
 * What is left to read aloud. Writes one text per voice take (films that share a sentence share its clip):
 *   node takes.mjs <film name>[+<film name>...] ...      e.g.  node takes.mjs credit+drawer catalogue+tables
 * Each take is saved as /tmp/tutorials/takes/<films>.json and printed; give the text to the voice, save the
 * sound next to it as <films>.mp3, then cut it with split-voice.mjs.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { VIDEOS } from "./videos/index.mjs";
import { clipOf } from "./voice.mjs";

const root = process.env.TUTORIALS_DIR ?? "/tmp/tutorials";
mkdirSync(path.join(root, "takes"), { recursive: true });
const wanted = process.argv.slice(2);
const seen = new Set();
const missing = (name) => VIDEOS.filter((v) => v.name === name).flatMap((v) => v.steps.map((s) => s.say)).filter((t) => !seen.has(t) && !existsSync(clipOf(path.join(root, "voice"), t)) && seen.add(t));
if (!wanted.length) {
  let total = 0;
  for (const name of new Set(VIDEOS.map((v) => v.name))) { const t = missing(name); if (t.length) { const n = t.join(" [pause] ").length; total += n; console.log(`${name}: ${t.length} sentences, ${n} characters`); } }
  console.log(`${total} characters to voice`);
}
for (const take of wanted) {
  const texts = take.split("+").flatMap(missing);
  writeFileSync(path.join(root, "takes", `${take}.json`), JSON.stringify(texts, null, 1));
  const text = texts.join(" [pause] ");
  console.log(`\n== ${take}: ${text.length} characters\n${text}`);
}
