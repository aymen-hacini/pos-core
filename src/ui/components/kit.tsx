import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type ComponentProps, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { firstIn, focusables, moveTo } from "../keynav";
import { LayerContext, useHotkeys, useLayer } from "../shortcuts";
import { play } from "../sound";
import { useTranslation } from "react-i18next";
import { isolateLtr } from "../../core/bidi";
import { formatDzd } from "../../core/money";
import { PosError } from "../../core/util";
import { i18n } from "../../i18n";
import { usePos } from "../store";

// ---- helpers ---------------------------------------------------------------

export function cx(...c: (string | false | null | undefined)[]): string {
  return c.filter(Boolean).join(" ");
}

export function errorText(e: unknown): string {
  const t = i18n.t.bind(i18n);
  if (e instanceof PosError) {
    const key = `errors.${e.code}`;
    return i18n.exists(key) ? t(key, e.details ?? {}) : `${t("errors.generic")} (${e.code})`;
  }
  const msg = e instanceof Error ? e.message : String(e);
  // Codes from the Rust side (network, files) arrive as plain messages: "host_unreachable", "port_in_use:47800:...".
  const [code, arg] = msg.split(":");
  if (code && /^[a-z_]+$/.test(code) && i18n.exists(`errors.${code}`)) return t(`errors.${code}`, { port: arg ?? "" });
  // SQLite trigger messages surface as plain errors.
  return `${t("errors.generic")}: ${msg}`;
}

/** Runs an action, toasts its error, returns whether it succeeded. */
export async function attempt(fn: () => Promise<unknown>, okText?: string): Promise<boolean> {
  try {
    await fn();
    if (okText) usePos.getState().toast("ok", okText);
    return true;
  } catch (e) {
    console.error(e);
    usePos.getState().toast("error", errorText(e));
    return false;
  }
}

/** Loads data and reloads when deps change. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): [T | undefined, () => void] {
  const [data, setData] = useState<T>();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    fn().then((d) => alive && setData(d)).catch((e) => usePos.getState().toast("error", errorText(e)));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return [data, useCallback(() => setTick((x) => x + 1), [])];
}

export function useMoney() {
  const numerals = usePos((s) => s.shop?.numerals ?? "latin");
  const { t } = useTranslation();
  return (n: number) => formatDzd(n, numerals, t("receipt.currency"));
}

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function fmtTime(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  return isolateLtr(`${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")} ${fmtTime(iso)}`);
}

// ---- components ------------------------------------------------------------

type Variant = "primary" | "secondary" | "danger" | "ghost" | "success";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-brand-600 text-white shadow-sm shadow-brand-900/10 hover:bg-brand-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none",
  success: "bg-brand-700 text-white shadow-sm shadow-brand-900/15 hover:bg-brand-800 disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none",
  secondary: "bg-white text-ink ring-1 ring-line hover:bg-slate-50 hover:ring-slate-300 disabled:text-slate-400",
  danger: "bg-white text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50 disabled:text-slate-400 disabled:ring-line",
  ghost: "text-ink/80 hover:bg-ink/5 disabled:text-slate-400",
};

export function Button({
  variant = "secondary",
  size = "md",
  className,
  kbd,
  hotkey,
  onClick,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" | "lg" | "xl"; kbd?: string; /** Shortcut that presses this button while its screen or dialog is on top. Shown on the button. "Alt+N|Insert" shows Alt+N. */ hotkey?: string }) {
  const hint = kbd ?? hotkey?.split("|")[0];
  const sizes = { sm: "h-8 px-3 text-sm", md: "h-10 px-4", lg: "h-12 px-5 text-lg", xl: "h-16 px-6 text-xl" };
  return (
    <button
      type="button"
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-[var(--radius-ctl)] font-semibold transition-[background-color,box-shadow,transform] duration-100 active:scale-[.97] disabled:cursor-not-allowed disabled:active:scale-100",
        VARIANTS[variant],
        sizes[size],
        className,
      )}
      onClick={(e) => { play("tap"); onClick?.(e); }}
      data-primary={variant === "primary" || variant === "success" ? "" : undefined}
      data-hotkey={hotkey}
      {...rest}
    >
      {children}
      {hint && <kbd className="ms-1 hidden lg:inline-flex">{hint}</kbd>}
    </button>
  );
}

export function Input({ className, ...rest }: ComponentProps<"input">) {
  const width = /(^|\s)w-/.test(className ?? "") ? "" : "w-full";
  return <input className={cx("h-10 rounded-[var(--radius-ctl)] border border-line bg-white px-3 outline-none transition-shadow placeholder:text-muted/70 focus:border-brand-500 focus:ring-4 focus:ring-brand-100", width, className)} {...rest} />;
}

/**
 * Amount field. On AZERTY keyboards the top-row keys type "&é\"'(" without
 * Shift; this maps the physical digit keys to digits so cashiers never have
 * to hold Shift.
 */
export function MoneyInput({ value, onChange, className, autoFocus, placeholder, onEnter, id }: { value: number | null; onChange: (v: number | null) => void; className?: string; autoFocus?: boolean; placeholder?: string; onEnter?: () => void; id?: string }) {
  const text = value === null ? "" : String(value);
  const parse = (raw: string) => {
    const digits = raw.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^\d-]/g, "");
    onChange(digits === "" || digits === "-" ? null : Number(digits));
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && onEnter) { e.preventDefault(); onEnter(); return; }
    const m = /^(?:Digit|Numpad)(\d)$/.exec(e.code);
    if (m && !/\d/.test(e.key) && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? el.value.length;
      parse(el.value.slice(0, start) + m[1] + el.value.slice(end));
    }
  };
  return (
    <Input
      id={id}
      inputMode="numeric"
      className={cx("num text-end", className)}
      autoFocus={autoFocus}
      placeholder={placeholder}
      value={text}
      onKeyDown={onKeyDown}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => parse(e.target.value)}
    />
  );
}

export function Select({ className, children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx("h-10 w-full rounded-[var(--radius-ctl)] border border-line bg-white px-2 outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-100", className)} {...rest}>
      {children}
    </select>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-3 py-1">
      <input type="checkbox" className="size-5 accent-brand-600" checked={checked} onChange={(e) => { play("tap"); onChange(e.target.checked); }} />
      <span>{label}</span>
    </label>
  );
}

/** Registers shortcuts from inside a Modal, so they live on that Modal's layer. */
export function Keys({ bindings }: { bindings: Parameters<typeof useHotkeys>[0] }) {
  useHotkeys(bindings);
  return null;
}

/** Makes a whole table row a control: click, or arrows then Enter. */
export function rowProps(open: () => void) {
  return { tabIndex: 0, "data-row": "", onClick: open, className: "cursor-pointer hover:bg-surface" };
}

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const layer = useLayer();
  const box = useRef<HTMLDivElement>(null);
  // Read while rendering: autoFocus has already moved the focus by the time effects run.
  const opener = useRef(document.activeElement);
  const waiting = useRef<HTMLElement | null>(null);
  useEffect(() => {
    play("open");
    const el = box.current!;
    layer.el = el;
    if (!el.contains(document.activeElement)) {
      const footer = focusables(el).filter((b) => !b.hasAttribute("data-close"));
      waiting.current = footer.find((b) => b.hasAttribute("data-primary")) ?? footer[0] ?? el;
      moveTo(waiting.current);
    }
    const from = opener.current;
    return () => {
      // Back to the button or field that opened the dialog, unless something else took the focus.
      setTimeout(() => {
        if (document.activeElement === document.body && from instanceof HTMLElement && from !== document.body && from.isConnected) from.focus({ preventScroll: true });
      }, 0);
    };
  }, [layer]);
  useEffect(() => {
    // Start on the first control of the body; lists still loading get it when they arrive, unless the user moved on.
    if (!waiting.current) return;
    const first = document.activeElement === waiting.current ? firstIn(box.current!.querySelector<HTMLElement>("[data-body]")!) : undefined;
    if (first || document.activeElement !== waiting.current) waiting.current = null;
    if (first) moveTo(first);
  });
  return (
    <LayerContext.Provider value={layer}>
      <Keys bindings={[{ keys: "Escape", run: onClose }]} />
      <div className="fixed inset-0 z-40 flex animate-fade items-center justify-center bg-ink/40 p-4 backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div ref={box} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className={cx("flex outline-none max-h-full w-full animate-pop flex-col rounded-[var(--radius-box)] bg-white shadow-2xl shadow-ink/20", wide ? "max-w-4xl" : "max-w-lg")}>
          <div className="flex items-center justify-between px-6 pt-5 pb-3">
            <h2 className="text-lg font-bold">{title}</h2>
            <button data-tour="modal-close" data-close className="grid size-8 place-items-center rounded-full text-xl leading-none text-muted transition-colors hover:bg-ink/5 hover:text-ink" onClick={onClose} aria-label="close">×</button>
          </div>
          <div data-body className="min-h-0 flex-1 overflow-y-auto px-6 pb-5">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 rounded-b-[var(--radius-box)] bg-surface/60 px-6 py-3">{footer}</div>}
        </div>
      </div>
    </LayerContext.Provider>
  );
}

export function Card({ title, actions, children, className, tour }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; tour?: string }) {
  return (
    <section data-tour={tour} className={cx("rounded-[var(--radius-box)] bg-white ring-1 ring-line", className)}>
      {(title || actions) && (
        <div className="flex items-center justify-between gap-2 px-5 pt-4 pb-1">
          <h3 className="font-bold">{title}</h3>
          <div className="flex gap-2">{actions}</div>
        </div>
      )}
      <div className="px-5 pt-2 pb-5">{children}</div>
    </section>
  );
}

export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <header className="flex min-h-16 items-center justify-between gap-3 px-6 pt-4 pb-2">
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-2 pb-6">{children}</div>
    </div>
  );
}

export function Table({ head, children, empty, tour }: { head: ReactNode[]; children: ReactNode; empty?: string; tour?: string }) {
  const hasRows = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <div data-tour={tour} className="overflow-x-auto rounded-[var(--radius-box)] bg-white ring-1 ring-line">
      <table className="w-full text-sm">
        <thead className="text-muted">
          <tr>{head.map((h, i) => <th key={i} className="border-b border-line px-3 py-2.5 text-start text-xs font-semibold">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line/70 [&_tr]:transition-colors">{children}</tbody>
      </table>
      {!hasRows && empty && <p className="p-10 text-center text-muted">{empty}</p>}
    </div>
  );
}

export function Badge({ children, tone = "slate" }: { children: ReactNode; tone?: "slate" | "green" | "red" | "amber" | "blue" }) {
  const tones = { slate: "bg-slate-100 text-slate-700", green: "bg-emerald-100 text-emerald-800", red: "bg-rose-100 text-rose-800", amber: "bg-amber-100 text-amber-800", blue: "bg-sky-100 text-sky-800" };
  return <span className={cx("inline-block rounded-full px-2 py-0.5 text-xs font-semibold", tones[tone])}>{children}</span>;
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: "good" | "bad" | "money" }) {
  return (
    <div className={cx("rounded-[var(--radius-box)] p-4 ring-1", tone === "money" ? "bg-brass-soft ring-brass/25" : "bg-white ring-line")}>
      <div className="text-sm text-muted">{label}</div>
      <div className={cx("num mt-1 text-2xl font-bold tracking-tight", tone === "good" && "text-brand-700", tone === "bad" && "text-rose-700", tone === "money" && "text-brass")}>{value}</div>
    </div>
  );
}

/** Big on-screen keypad for PINs and amounts on touch screens. */
export function Keypad({ onKey }: { onKey: (k: string) => void }) {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"];
  return (
    <div className="grid grid-cols-3 gap-2" dir="ltr">
      {keys.map((k) => (
        <button key={k} type="button" onClick={() => { play("tap"); onKey(k); }} className="h-16 rounded-[var(--radius-box)] bg-white text-2xl font-semibold ring-1 ring-line transition-transform hover:bg-slate-50 active:scale-95 active:bg-brand-50">
          {k}
        </button>
      ))}
    </div>
  );
}

export function Toasts() {
  const toasts = usePos((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2">
      {toasts.map((t) => (
        <div key={t.id} role="status" className={cx("animate-rise rounded-full px-5 py-2.5 font-semibold text-white shadow-lg shadow-ink/20", t.kind === "ok" ? "bg-ink" : "bg-rose-700")}>
          {t.kind === "ok" ? "✓ " : ""}{t.text}
        </div>
      ))}
    </div>
  );
}

export function ConfirmReason({ title, onConfirm, onClose, danger }: { title: string; onConfirm: (reason: string) => Promise<boolean>; onClose: () => void; danger?: boolean }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button data-primary variant={danger ? "danger" : "primary"} disabled={!reason.trim() || busy} onClick={async () => { setBusy(true); if (await onConfirm(reason)) onClose(); setBusy(false); }}>
            {t("common.confirm")}
          </Button>
        </>
      }
    >
      <Field label={t("common.reason")}>
        <Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Modal>
  );
}
