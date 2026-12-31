/**
 * Cuts one voice take into the clips of its steps.
 *   node split-voice.mjs <take.mp3> <video id>[,<video id>...]
 * The take reads every step of the videos in order, separated by [pause], so the
 * longest silences are the cuts. The result is checked against the text length.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { VIDEOS } from "./videos/index.mjs";

const [take, ids, root = "/tmp/tutorials"] = process.argv.slice(2);
const steps = ids.split(",").flatMap((id) => {
  const v = VIDEOS.find((v) => v.id === id || v.id.startsWith(id + "-"));
  if (!v) throw new Error(`no video ${id}`);
  return v.steps.map((s, i) => ({ id: v.id, i, say: s.say }));
});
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
for (const id of new Set(steps.map((s) => s.id))) { rmSync(path.join(root, "voice", id), { recursive: true, force: true }); mkdirSync(path.join(root, "voice", id), { recursive: true }); }
let odd = 0;
steps.forEach((s, k) => {
  const from = Math.max(0, pts[cuts[k]].end - 0.06), to = Math.min(total, pts[cuts[k + 1]].start + 0.12);
  const speed = (s.say.length + 4) * rate / (to - from);
  if (speed > 1.6 || speed < 0.62) { odd++; console.log(`  check ${s.id}/${s.i}: ${(to - from).toFixed(1)}s for "${s.say.slice(0, 50)}"`); }
  execFileSync("ffmpeg", ["-y", "-v", "error", "-i", take, "-ss", from.toFixed(3), "-to", to.toFixed(3), "-af", "afade=t=in:d=0.02", "-ar", "48000", path.join(root, "voice", s.id, `${String(s.i).padStart(2, "0")}.wav`)]);
});
console.log(`${n} clips from ${total.toFixed(1)}s; shortest cut silence ${Math.min(...used).toFixed(2)}s, longest one left inside a sentence ${Math.max(0, ...rest).toFixed(2)}s; ${odd} to check`);
