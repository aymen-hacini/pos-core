/** node tutorials/build.mjs [--still] [--jobs n] [<set>/<name> | <set> | <name>...]   (needs `npm run dev` running) */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { launch, record } from "./recorder.mjs";
import { VIDEOS } from "./videos/index.mjs";

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); if (i < 0) return false; args.splice(i, 1); return true; };
const val = (n, d) => { const i = args.indexOf(n); if (i < 0) return d; return args.splice(i, 2)[1]; };
const still = flag("--still");
const jobs = Number(val("--jobs", still ? 3 : 1));
const root = val("--dir", "/tmp/tutorials");
const opts = { still, work: path.join(root, "work"), voice: path.join(root, "voice"), out: path.join(root, "out") };
mkdirSync(opts.work, { recursive: true });
const list = args.length ? VIDEOS.filter((v) => args.some((a) => v.id === a || v.name === a || v.id.startsWith(a + "/"))) : VIDEOS;
const browser = await launch();
let failed = 0;
const queue = [...list];
await Promise.all(Array.from({ length: jobs }, async () => {
  for (let v; (v = queue.shift());) {
    try {
      const r = await record(browser, v, opts);
      console.log(`ok   ${v.id}  ${r.seconds ? `${r.seconds.toFixed(0)}s ${r.fps.toFixed(0)}fps voice ${r.voiced}/${v.steps.length}` : `${r.steps} pictures`}${r.errors.length ? "\n     " + r.errors.join("\n     ") : ""}`);
    } catch (e) { failed++; console.log(`FAIL ${v.id}  ${e.message}`); }
  }
}));
await browser.close();
process.exit(failed ? 1 : 0);
