/**
 * Cuts one voice take into its sentences:  node split-voice.mjs <take.mp3>
 * Next to the sound sits <take>.json, the list of sentences in reading order (see takes.mjs).
 * They were read with [pause] between them, so the longest silences are the cuts, and the
 * result is checked against the text length.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { clipOf } from "./voice.mjs";

const take = process.argv[2];
const voice = path.join(process.env.TUTORIALS_DIR ?? "/tmp/tutorials", "voice");
mkdirSync(voice, { recursive: true });
const steps = JSON.parse(readFileSync(take.replace(/\.\w+$/, ".json"), "utf8")).map((say, i) => ({ say, i }));
const log = spawnSync("ffmpeg", ["-hide_banner", "-i", take, "-af", "silencedetect=noise=-38dB:d=0.15", "-f", "null", "-"]).stderr.toString();
const total = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", take]));
const quiet = [...log.matchAll(/silence_end: ([\d.]+) \| silence_duration: ([\d.]+)/g)].map((m) => ({ end: +m[1], start: m[1] - m[2], d: +m[2] })).filter((q) => q.start > 0.3 && q.end < total - 0.3);
// Dynamic programming: which silences are the cuts? Long silences and a steady reading speed both count.
const n = steps.length, chars = steps.map((s) => s.say.length + 4), rate = total / chars.reduce((a, b) => a + b, 0);
const pts = [{ start: 0, end: 0, d: 0 }, ...quiet, { start: total, end: total, d: 0 }];
const best = Array.from({ length: n + 1 }, () => Array(pts.length).fill(null));
best[0][0] = { c: 0 };
for (let k = 1; k <= n; k++) for (let j = 1; j < pts.length; j++) for (let p = 0; p < j; p++) {
  const b = best[k - 1][p];
  if (!b) continue;
  const len = (pts[j].start - pts[p].end) / (chars[k - 1] * rate);
  const c = b.c + 6 * Math.log(Math.max(len, 0.01)) ** 2 - (j < pts.length - 1 ? 8 * Math.min(pts[j].d, 0.9) : 0);
  if (!best[k][j] || c < best[k][j].c) best[k][j] = { c, p };
}
const cuts = [pts.length - 1];
for (let k = n; k > 0; k--) cuts.unshift(best[k][cuts[0]].p);
const used = cuts.slice(1, -1).map((j) => pts[j].d), rest = quiet.filter((_, i) => !cuts.includes(i + 1)).map((q) => q.d);
let odd = 0;
steps.forEach((s, k) => {
  const from = Math.max(0, pts[cuts[k]].end - 0.06), to = Math.min(total, pts[cuts[k + 1]].start + 0.12);
  const speed = (s.say.length + 4) * rate / (to - from);
  if (process.argv[3]) console.log(`${s.i} ${from.toFixed(2)}-${to.toFixed(2)} x${speed.toFixed(2)} before ${k ? pts[cuts[k]].d.toFixed(2) : "-"} ${s.say.slice(0, 40)}`);
  if (speed > 1.6 || speed < 0.62) { odd++; console.log(`  check ${s.i}: ${(to - from).toFixed(1)}s for "${s.say.slice(0, 50)}"`); }
  execFileSync("ffmpeg", ["-y", "-v", "error", "-i", take, "-ss", from.toFixed(3), "-to", to.toFixed(3), "-af", "afade=t=in:d=0.02", "-ar", "48000", clipOf(voice, s.say)]);
});
console.log(`${n} clips from ${total.toFixed(1)}s; shortest cut silence ${Math.min(...used).toFixed(2)}s, longest one left inside a sentence ${Math.max(0, ...rest).toFixed(2)}s; ${odd} to check`);
