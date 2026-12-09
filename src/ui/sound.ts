/**
 * Small synthesized sounds (Web Audio, no files, works offline). Soft and
 * short on purpose: a busy shop hears them dozens of times an hour.
 * Muted state lives in localStorage so each PC can choose.
 */
type Sound = "tap" | "add" | "remove" | "success" | "error" | "open";

const KEY = "pos.sound";
let ctx: AudioContext | null = null;
let enabled = localStorage.getItem(KEY) !== "off";
const listeners = new Set<(on: boolean) => void>();

export function soundEnabled(): boolean {
  return enabled;
}

export function setSoundEnabled(on: boolean): void {
  enabled = on;
  localStorage.setItem(KEY, on ? "on" : "off");
  listeners.forEach((l) => l(on));
  if (on) play("tap");
}

export function onSoundChange(l: (on: boolean) => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

function tone(ac: AudioContext, freq: number, start: number, dur: number, gain: number, type: OscillatorType = "sine") {
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, ac.currentTime + start);
  g.gain.setValueAtTime(0, ac.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, ac.currentTime + start + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + start + dur);
  o.connect(g).connect(ac.destination);
  o.start(ac.currentTime + start);
  o.stop(ac.currentTime + start + dur + 0.02);
}

export function play(sound: Sound): void {
  if (!enabled) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    const ac = ctx;
    switch (sound) {
      case "tap":
        tone(ac, 1800, 0, 0.03, 0.04, "triangle");
        break;
      case "add":
        tone(ac, 880, 0, 0.07, 0.06, "triangle");
        tone(ac, 1320, 0.035, 0.08, 0.04, "triangle");
        break;
      case "remove":
        tone(ac, 520, 0, 0.08, 0.05, "triangle");
        break;
      case "open":
        tone(ac, 660, 0, 0.06, 0.035);
        break;
      case "success":
        // Two-note chime, then a short coin shimmer.
        tone(ac, 1046.5, 0, 0.22, 0.07);
        tone(ac, 1568, 0.09, 0.32, 0.06);
        tone(ac, 3136, 0.16, 0.12, 0.015, "triangle");
        tone(ac, 2637, 0.2, 0.12, 0.012, "triangle");
        break;
      case "error":
        tone(ac, 220, 0, 0.16, 0.06, "square");
        tone(ac, 185, 0.09, 0.18, 0.05, "square");
        break;
    }
  } catch {
    // Audio is a nicety; never let it break a sale.
  }
}
