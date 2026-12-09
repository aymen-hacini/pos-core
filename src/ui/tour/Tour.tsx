import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { create } from "zustand";
import { cx } from "../components/kit";
import { play } from "../sound";
import { usePos } from "../store";
import { topLayer } from "../shortcuts";
import { LESSONS, type Lesson, type Step } from "./lessons";

interface TourState {
  lesson: Lesson | null;
  step: number;
  playing: boolean;
  start(id: string): void;
  stop(): void;
  go(step: number): void;
  setPlaying(p: boolean): void;
}

/** Checkout listens for these to set the real cart aside during a lesson. */
export const TOUR_EVENT = "pos:tour";

export const useTour = create<TourState>((set, get) => ({
  lesson: null,
  step: 0,
  playing: true,
  start(id) {
    const lesson = LESSONS.find((l) => l.id === id) ?? null;
    if (!lesson) return;
    window.dispatchEvent(new CustomEvent(TOUR_EVENT, { detail: "start" }));
    set({ lesson, step: 0, playing: true });
  },
  stop() {
    closeAllModals();
    window.dispatchEvent(new CustomEvent(TOUR_EVENT, { detail: "end" }));
    set({ lesson: null, step: 0 });
    usePos.getState().go("guide");
  },
  go(step) {
    const l = get().lesson;
    if (!l) return;
    if (step >= l.steps.length) return get().stop();
    set({ step: Math.max(0, step) });
  },
  setPlaying(p) {
    set({ playing: p });
  },
}));

/** Closes dialogs a lesson opened, top first, one per frame so each can unmount. */
function closeAllModals(tries = 6) {
  if (topLayer() === 0 || tries === 0) return;
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  setTimeout(() => closeAllModals(tries - 1), 40);
}

function findTarget(target: string | undefined): HTMLElement | null {
  if (!target) return null;
  const all = document.querySelectorAll<HTMLElement>(`[data-tour="${target}"]`);
  // The last match is the one in the top-most dialog.
  return all[all.length - 1] ?? null;
}

async function waitFor(target: string | undefined, ms = 1800): Promise<HTMLElement | null> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const el = findTarget(target);
    if (el && el.getBoundingClientRect().width > 0) return el;
    await new Promise((r) => setTimeout(r, 60));
  }
  return null;
}

const MOVE_MS = 650;

export function TourOverlay() {
  const { t } = useTranslation();
  const { lesson, step, playing } = useTour();
  const shift = usePos((s) => s.shift);
  const modules = usePos((s) => s.modules);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [cursor, setCursor] = useState({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
  const [ripple, setRipple] = useState(0);
  const [ready, setReady] = useState(false);
  const run = useRef(0);

  const blocked = lesson && ((lesson.needsShift && !shift) || (lesson.needsModule && !modules.has(lesson.needsModule)));
  const current: Step | undefined = blocked ? { key: "needShift", screen: "shift", target: "open-shift" } : lesson?.steps[step];
  const textKey = blocked ? "tour.needShift" : lesson ? `tour.lessons.${lesson.id}.${current?.key}` : "";

  // Run each step: switch screen, find the element, glide the cursor, maybe click.
  useEffect(() => {
    if (!lesson || !current) return;
    const id = ++run.current;
    setReady(false);
    (async () => {
      if (current.screen && usePos.getState().screen !== current.screen) usePos.getState().go(current.screen);
      const el = await waitFor(current.target);
      if (id !== run.current) return;
      if (!el) {
        if (current.optional && !blocked) useTour.getState().go(step + 1);
        else { setRect(null); setReady(true); }
        return;
      }
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      const r = el.getBoundingClientRect();
      setRect(r);
      setCursor({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
      await new Promise((res) => setTimeout(res, MOVE_MS + 80));
      if (id !== run.current) return;
      if (current.click && !blocked) {
        setRipple((n) => n + 1);
        play("tap");
        await new Promise((res) => setTimeout(res, 180));
        el.click();
        await new Promise((res) => setTimeout(res, 250));
        const after = findTarget(current.target);
        setRect(after ? after.getBoundingClientRect() : null);
      }
      setReady(true);
    })();
  }, [lesson, step, blocked]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-advance while playing: time scales with the caption length.
  useEffect(() => {
    if (!lesson || !ready || !playing || blocked) return;
    const words = t(textKey).split(/\s+/).length;
    const id = setTimeout(() => useTour.getState().go(step + 1), Math.min(9000, 1800 + words * 260));
    return () => clearTimeout(id);
  }, [ready, playing, step, lesson, textKey, blocked, t]);

  // Tour keys win over everything else while a lesson runs.
  useEffect(() => {
    if (!lesson) return;
    const rtl = document.documentElement.dir === "rtl";
    const h = (e: KeyboardEvent) => {
      const next = rtl ? "ArrowLeft" : "ArrowRight";
      const prev = rtl ? "ArrowRight" : "ArrowLeft";
      if (e.key === "Escape" && e.isTrusted) { e.preventDefault(); e.stopImmediatePropagation(); useTour.getState().stop(); }
      else if (e.key === next) { e.preventDefault(); e.stopImmediatePropagation(); useTour.getState().go(step + 1); }
      else if (e.key === prev) { e.preventDefault(); e.stopImmediatePropagation(); useTour.getState().go(step - 1); }
      else if (e.key === " ") { e.preventDefault(); e.stopImmediatePropagation(); useTour.getState().setPlaying(!playing); }
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [lesson, step, playing]);

  useLayoutEffect(() => {
    if (!lesson) return;
    const onResize = () => {
      const el = findTarget(current?.target);
      if (el) setRect(el.getBoundingClientRect());
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [lesson, current?.target]);

  if (!lesson) return null;
  const total = blocked ? 1 : lesson.steps.length;
  const pad = 6;
  const bubbleBelow = !rect || rect.bottom < window.innerHeight * 0.62;
  const bubbleStyle: React.CSSProperties = rect
    ? {
        top: bubbleBelow ? Math.min(rect.bottom + 18, window.innerHeight - 190) : undefined,
        bottom: bubbleBelow ? undefined : Math.max(12, window.innerHeight - rect.top + 18),
        left: Math.max(12, Math.min(rect.left + rect.width / 2 - 170, window.innerWidth - 352)),
      }
    : { top: "50%", left: "50%", transform: "translate(-50%, -50%)" };

  return (
    <div className="pointer-events-none fixed inset-0 z-[60]" aria-live="polite">
      {/* Spotlight: everything but the target is dimmed. */}
      {rect ? (
        <div
          className="absolute rounded-xl ring-2 ring-brand-500 transition-all duration-500 ease-out"
          style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2, boxShadow: "0 0 0 9999px rgb(19 35 45 / .45)" }}
        />
      ) : (
        <div className="absolute inset-0 bg-ink/45" />
      )}

      {/* The cursor glides to the target. */}
      <div className="absolute top-0 left-0 transition-transform ease-[cubic-bezier(.3,.8,.25,1)]" style={{ transform: `translate(${cursor.x}px, ${cursor.y}px)`, transitionDuration: `${MOVE_MS}ms` }}>
        {ripple > 0 && <span key={ripple} className="absolute -top-5 -left-5 size-10 animate-ripple rounded-full bg-brand-500" />}
        <svg width="28" height="34" viewBox="0 0 28 34" className="-translate-x-1 -translate-y-1 drop-shadow-lg">
          <path d="M3 2 L3 26 L9.5 20 L14 31 L18.5 29 L14 18.5 L23 18.5 Z" fill="white" stroke="#13232d" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      </div>

      {/* Caption */}
      <div key={`${lesson.id}-${step}`} className="pointer-events-auto absolute w-[340px] animate-rise rounded-2xl bg-white p-4 shadow-2xl shadow-ink/30" style={bubbleStyle}>
        <div className="mb-1 flex items-center justify-between text-xs text-muted">
          <span>{t(`tour.lessons.${lesson.id}.title`)}</span>
          <span className="num">{Math.min(step + 1, total)} / {total}</span>
        </div>
        <p className="text-[15px] leading-relaxed">{t(textKey)}</p>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-surface">
          <div className="h-full rounded-full bg-brand-500 transition-all duration-500" style={{ width: `${((Math.min(step + 1, total)) / total) * 100}%` }} />
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button className="rounded-lg px-2 py-1 text-sm text-muted hover:bg-surface" onClick={() => useTour.getState().stop()}>{t("tour.exit")}</button>
          <div className="ms-auto flex gap-1">
            <TourBtn onClick={() => useTour.getState().go(step - 1)} disabled={step === 0 || !!blocked}>{t("tour.prev")}</TourBtn>
            {!blocked && <TourBtn onClick={() => useTour.getState().setPlaying(!playing)}>{playing ? t("tour.pause") : t("tour.play")}</TourBtn>}
            <TourBtn primary onClick={() => (blocked ? useTour.getState().stop() : useTour.getState().go(step + 1))}>
              {blocked || step + 1 >= total ? t("tour.done") : t("tour.next")}
            </TourBtn>
          </div>
        </div>
      </div>
    </div>
  );
}

function TourBtn({ children, onClick, disabled, primary }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; primary?: boolean }) {
  return (
    <button
      disabled={disabled}
      onClick={() => { play("tap"); onClick(); }}
      className={cx("rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors disabled:opacity-40", primary ? "bg-brand-600 text-white hover:bg-brand-700" : "bg-surface hover:bg-line")}
    >
      {children}
    </button>
  );
}
