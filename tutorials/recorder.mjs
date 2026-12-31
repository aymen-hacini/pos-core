/**
 * Plays one tutorial in the real app (dev server, demo database) and captures it.
 *
 * The page being filmed is studio.html: the app in an iframe, with the cursor, the
 * highlight and the caption bar drawn around it. Chrome's screencast gives JPEG
 * frames with timestamps; ffmpeg turns them into a constant 30 fps MP4 and places
 * each step's voice clip at the moment that step started.
 */
import { createRequire } from "node:module";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { clipOf } from "./voice.mjs";
import { EDITIONS } from "../src/core/editions.ts";

/** Every film happens on the same morning, so a video can be made again and look the same. */
export const NOW = "2026-11-18T10:20:00+01:00";

const { chromium } = createRequire(import.meta.url)("playwright");
const HERE = import.meta.dirname;
const URL = "http://localhost:1420";
const SPEECH_CPS = 13.5; // characters per second, used while a step has no voice clip yet
const GAP = 350; // silence after each step's voice
let pace = 1; // pictures-only runs hurry
const sleep = (ms) => new Promise((r) => setTimeout(r, ms * pace));

export const launch = () => chromium.launch({ args: ["--force-color-profile=srgb", "--lang=fr-FR"], env: { ...process.env, LANGUAGE: "fr" } });

/** "@pay" is shorthand for [data-tour="pay"]; anything else is a Playwright selector. */
const sel = (q) => (q.startsWith("@") ? q.replace(/^@([\w-]+)/, '[data-tour="$1"]') : q);

class Stage {
  constructor(page, app, still) { this.page = page; this.app = app; this.still = still; }
  loc(q) { return typeof q === "string" ? this.app.locator(sel(q)).locator("visible=true").last() : q; }
  async box(q) {
    const l = this.loc(q);
    await l.waitFor({ state: "visible", timeout: 6000 });
    await l.scrollIntoViewIfNeeded();
    await sleep(60);
    return l.boundingBox();
  }
  /** Glides the cursor to an element (or to a fraction of it) and rings it. */
  async point(q, { at = [0.5, 0.5], ring = true, ms = 600 } = {}) {
    const r = await this.box(q);
    const x = r.x + r.width * at[0], y = Math.min(r.y + r.height * at[1], 712);
    await this.page.evaluate(([x, y, r, ring, ms]) => { S.clear(); S.move(x, y, ms); if (ring) S.ring(r); }, [x, y, r, ring, ms]);
    await sleep(ms + 60);
    await this.page.mouse.move(x, y);
    return { x, y };
  }
  async click(q, o = {}) {
    const { x, y } = await this.point(q, o);
    await sleep(120);
    await this.page.evaluate(() => S.ripple());
    await this.page.mouse.click(x, y);
    await sleep(120);
    await this.page.evaluate(() => S.clear());
    await sleep(o.after ?? 350);
  }
  /** Dims everything but one area. */
  async spot(q, ms = 0) {
    const r = await this.box(q);
    const y = Math.min(r.y + r.height, 720);
    const box = { x: r.x, y: r.y, width: r.width, height: y - r.y };
    await this.page.evaluate(([b]) => { S.clear(); S.spot(b); S.move(b.x + b.width / 2, b.y + b.height * 0.6, 600); }, [box]);
    await sleep(600 + ms);
  }
  async type(q, text, { clear = false, delay = 70, ...o } = {}) {
    if (q) await this.click(q, { after: 80, ...o });
    if (clear) await this.page.keyboard.press("Control+A");
    await this.page.keyboard.type(text, { delay });
    await sleep(200);
  }
  /** Date and time fields: typing into them depends on the browser's language, so the value is set at once. */
  async fill(q, value) { await this.point(q); await this.loc(q).fill(value); await sleep(300); }
  async select(q, value) { await this.point(q); await this.loc(q).selectOption(value); await sleep(400); }
  async key(k, label = k) { await this.page.evaluate((l) => S.key(l), label); await sleep(250); await this.page.keyboard.press(k); await sleep(450); }
  /** A barcode scanner is a very fast keyboard that ends with Enter. */
  async scan(code) { await this.page.evaluate((l) => S.key("▌▍▌▎▌▍ " + l), code); await this.page.keyboard.type(code, { delay: 6 }); await this.page.keyboard.press("Enter"); await sleep(600); }
  async clear() { await this.page.evaluate(() => S.clear()); }
  async scroll(q, dy, ms = 700) { await this.point(q, { ring: false }); const n = 14; for (let i = 0; i < n; i++) { await this.page.mouse.wheel(0, dy / n); await sleep(ms / n); } }
  wait(ms) { return sleep(ms); }
  /** Runs in the app with its live modules: fn({ store, ctx, me, load }, arg). */
  run(fn, arg) { return runInApp(this.app, fn, arg); }
  go(screen) { return this.run(({ store }, s) => store.usePos.getState().go(s), screen); }
  nav(screen, o) { return this.click(`@nav-${screen}`, o); }
  close() { return this.click("@modal-close"); }
  /** A full-screen title in the middle of a film ("the second till"). */
  async card(title, sub = "", ms = 1500) { await this.page.evaluate(([t, s]) => { S.clear(); S.card(t, s); }, [title, sub]); await sleep(500 + ms); }
  async uncard() { await this.page.evaluate(() => S.uncard()); await sleep(450); }
  /** The customer screen, shown in a corner like a second monitor. */
  async second(on = true) { await this.page.evaluate((v) => S.second(v), on); await sleep(1200); }
}

export function runInApp(frame, fn, arg) {
  return frame.evaluate(async ([src, arg]) => {
    const load = (p) => import(/* @vite-ignore */ "/src/" + p);
    const store = await load("ui/store.ts");
    const s = store.usePos.getState();
    const me = s.user ? { id: s.user.id, role: s.user.role } : null;
    return (0, eval)(`(${src})`)({ store, ctx: s.ctx, me, load }, arg);
  }, [String(fn), arg]);
}

const seconds = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString());

/**
 * opts.still: no filming, save one picture at the end of each step (fast check).
 * opts.voice: folder of clips, one per sentence (see voice.mjs).
 */
export async function record(browser, video, opts) {
  if (opts.still) pace = 0.3;
  const work = path.join(opts.work, video.id.replace("/", "-"));
  rmSync(work, { recursive: true, force: true });
  mkdirSync(path.join(work, "f"), { recursive: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: opts.still ? 1 : 4 / 3, locale: "fr-FR", timezoneId: "Africa/Algiers" });
  const page = await context.newPage();
  await page.clock.setSystemTime(new Date(NOW));
  const errors = [];
  page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 300)); });
  page.on("dialog", (d) => d.accept());
  // Each video runs in the edition of its business, so the shop sees its own app.
  await page.route("**/src/edition.ts*", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: (await res.text()).replace(/const id = [^;]+;/, `const id = ${JSON.stringify(video.edition)};`) });
  });
  await page.route("**/__studio", (r) => r.fulfill({ contentType: "text/html", body: readFileSync(path.join(HERE, "studio.html"), "utf8") }));
  if (video.mock) await video.mock(page, context);
  // Links to WhatsApp open nothing while filming.
  await page.addInitScript(() => { window.open = () => null; window.print = () => {}; localStorage.setItem("pos.sound", "0"); });
  await page.goto(`${URL}/__studio`);
  await page.evaluate(([t, s, g]) => S.card(t, s, g), [video.title, video.sub ?? "", EDITIONS[video.edition].glyph]);
  await page.evaluate(() => { document.querySelector("#app").src = "/"; });
  await sleep(300);
  const app = page.frames().find((f) => f !== page.mainFrame());
  await app.waitForFunction(() => document.querySelector("#root")?.children.length && !/^جارٍ التحميل/.test(document.body.innerText.trim()), null, { timeout: 60000 });
  if (video.seed) await video.seed((fn, arg) => runInApp(app, fn, arg), app);
  // The film shows the desktop app: no "browser demo" banner. Leaving and reopening the first screen shows the seeded data.
  await runInApp(app, async ({ store }, seeded) => {
    const s = store.usePos;
    s.subscribe((v) => { if (v.demo) s.setState({ demo: false }); });
    s.setState({ demo: false });
    if (seeded) { s.getState().go("guide"); await new Promise((r) => setTimeout(r, 150)); s.getState().go("checkout"); }
  }, !!video.seed);
  await page.evaluate(() => document.fonts.ready);
  await sleep(600);
  if (opts.still) await page.screenshot({ path: path.join(work, "s00.png") });

  const frames = [];
  let cdp;
  if (!opts.still) {
    cdp = await context.newCDPSession(page);
    cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
      const f = path.join(work, "f", `${String(frames.length).padStart(5, "0")}.jpg`);
      writeFileSync(f, Buffer.from(data, "base64"));
      frames.push({ f, t: metadata.timestamp });
      cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    });
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 93, maxWidth: 1920, maxHeight: 1080 });
    await sleep(500);
  }
  const s = new Stage(page, app, opts.still);
  const marks = [];
  const t0 = Date.now() / 1000;
  for (let i = 0; i < video.steps.length; i++) {
    const step = video.steps[i];
    const c = clipOf(opts.voice, step.say);
    const has = existsSync(c);
    const need = (has ? seconds(c) : Math.max(1.6, step.say.length / SPEECH_CPS)) * 1000 + GAP;
    const start = Date.now();
    marks.push({ at: start / 1000, clip: has ? c : null });
    await page.evaluate(([t, p]) => S.caption(t, p), [step.cap ?? step.say, (i + 1) / video.steps.length]);
    if (i === 0) { await sleep(opts.still ? 50 : Math.min(need, 2600)); await page.evaluate(() => S.uncard()); await sleep(450); }
    try {
      await sleep(opts.still ? 0 : 250);
      if (step.do) await step.do(s);
    } catch (e) {
      await page.screenshot({ path: path.join(work, `FAIL-${i}.png`) });
      await context.close();
      throw new Error(`${video.id} step ${i} "${step.say.slice(0, 40)}": ${e.message.split("\n").slice(0, 4).join(" | ")}`);
    }
    const over = Date.now() - start - need;
    if (over > 2500) errors.push(`note: step ${i} runs ${(over / 1000).toFixed(1)}s longer than its voice`);
    if (opts.still) await page.screenshot({ path: path.join(work, `s${String(i + 1).padStart(2, "0")}.png`) });
    else if (over < 0) await sleep(-over);
  }
  if (opts.still) { await context.close(); return { errors, steps: video.steps.length }; }
  await sleep(500);
  const end = Date.now() / 1000;
  await cdp.send("Page.stopScreencast");
  await context.close();

  // Frames only arrive when something moves: hold each one until the next.
  const list = frames.filter((f) => f.t <= end);
  const first = Math.max(0, list.findIndex((f) => f.t >= t0) - 1);
  const used = list.slice(first);
  let txt = "ffconcat version 1.0\n";
  used.forEach((f, i) => { const from = i === 0 ? t0 : f.t; const to = used[i + 1]?.t ?? end; txt += `file '${f.f}'\nduration ${Math.max(0.001, to - from).toFixed(4)}\n`; });
  txt += `file '${used.at(-1).f}'\n`;
  writeFileSync(path.join(work, "frames.txt"), txt);
  const total = end - t0;
  const out = path.join(opts.out, video.file);
  mkdirSync(path.dirname(out), { recursive: true });
  const voiced = marks.filter((m) => m.clip);
  const args = ["-y", "-v", "error", "-safe", "0", "-f", "concat", "-i", path.join(work, "frames.txt")];
  for (const m of voiced) args.push("-i", m.clip);
  const v = "[0:v]fps=30,scale=1920:1080:flags=lanczos,format=yuv420p[v]";
  let a = "";
  if (voiced.length) {
    a = ";" + voiced.map((m, i) => `[${i + 1}:a]aresample=48000,adelay=${Math.round((m.at - t0) * 1000) + 200}:all=1[a${i}]`).join(";")
      + `;${voiced.map((_, i) => `[a${i}]`).join("")}amix=inputs=${voiced.length}:normalize=0,loudnorm=I=-16:TP=-1.5,aresample=48000,apad[a]`;
  } else { args.push("-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono"); }
  args.push("-filter_complex", v + a, "-map", "[v]", "-map", voiced.length ? "[a]" : "1:a", "-t", total.toFixed(2),
    "-c:v", "libx264", "-preset", "medium", "-crf", "21", "-tune", "animation", "-g", "150", "-c:a", "aac", "-b:a", "128k", "-ac", "1", "-movflags", "+faststart", out);
  // Low priority: another film may be recording at the same time.
  await promisify(execFile)("nice", ["-n", "15", "ffmpeg", "-nostdin", ...args]);
  rmSync(path.join(work, "f"), { recursive: true, force: true });
  return { errors, out, seconds: total, fps: used.length / total, voiced: voiced.length };
}
