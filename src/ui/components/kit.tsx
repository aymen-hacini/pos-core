import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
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
    return i18n.exists(key) ? t(key) : `${t("errors.generic")} (${e.code})`;
  }
  const msg = e instanceof Error ? e.message : String(e);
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
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")} ${fmtTime(iso)}`;
}

// ---- components ------------------------------------------------------------

type Variant = "primary" | "secondary" | "danger" | "ghost" | "success";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-brand-600 text-white hover:bg-brand-700 disabled:bg-slate-300",
  success: "bg-emerald-600 text-white hover:bg-emerald-700 disabled:bg-slate-300",
  secondary: "bg-white text-slate-800 border border-slate-300 hover:bg-slate-50 disabled:text-slate-400",
  danger: "bg-rose-600 text-white hover:bg-rose-700 disabled:bg-slate-300",
  ghost: "text-slate-700 hover:bg-slate-200/70 disabled:text-slate-400",
};

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" | "lg" | "xl" }) {
  const sizes = { sm: "h-8 px-3 text-sm", md: "h-10 px-4", lg: "h-12 px-5 text-lg", xl: "h-16 px-6 text-xl" };
  return (
    <button
      type="button"
      className={cx("inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors active:scale-[.98] disabled:cursor-not-allowed", VARIANTS[variant], sizes[size], className)}
      {...rest}
    />
  );
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  const width = /(^|\s)w-/.test(className ?? "") ? "" : "w-full";
  return <input className={cx("h-10 rounded-lg border border-slate-300 bg-white px-3 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100", width, className)} {...rest} />;
}

export function MoneyInput({ value, onChange, className, autoFocus, placeholder }: { value: number | null; onChange: (v: number | null) => void; className?: string; autoFocus?: boolean; placeholder?: string }) {
  return (
    <Input
      inputMode="numeric"
      className={cx("num text-end", className)}
      autoFocus={autoFocus}
      placeholder={placeholder}
      value={value === null ? "" : String(value)}
      onChange={(e) => {
        const digits = e.target.value.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^\d-]/g, "");
        onChange(digits === "" || digits === "-" ? null : Number(digits));
      }}
    />
  );
}

export function Select({ className, children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx("h-10 w-full rounded-lg border border-slate-300 bg-white px-2 outline-none focus:border-brand-500", className)} {...rest}>
      {children}
    </select>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-semibold text-slate-600">{label}</span>
      {children}
      {hint && <span className="block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-3 py-1">
      <input type="checkbox" className="size-5 accent-brand-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

/** Open modals, newest last: Escape closes only the top one. */
const modalStack: symbol[] = [];

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const me = Symbol("modal");
    modalStack.push(me);
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape" && modalStack[modalStack.length - 1] === me) {
        e.stopImmediatePropagation();
        closeRef.current();
      }
    };
    window.addEventListener("keydown", h);
    return () => {
      window.removeEventListener("keydown", h);
      modalStack.splice(modalStack.indexOf(me), 1);
    };
  }, []);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx("flex max-h-full w-full flex-col rounded-2xl bg-white shadow-2xl", wide ? "max-w-4xl" : "max-w-lg")}>
        <div className="flex items-center justify-between border-b px-5 py-3">
          <h2 className="text-lg font-bold">{title}</h2>
          <button className="rounded-lg px-2 text-2xl leading-none text-slate-500 hover:bg-slate-100" onClick={onClose} aria-label="close">×</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx("rounded-xl border border-slate-200 bg-white", className)}>
      {(title || actions) && (
        <div className="flex items-center justify-between gap-2 border-b px-4 py-2.5">
          <h3 className="font-bold">{title}</h3>
          <div className="flex gap-2">{actions}</div>
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between gap-3 border-b bg-white px-5 py-3">
        <h1 className="text-xl font-bold">{title}</h1>
        <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
    </div>
  );
}

export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: string }) {
  const hasRows = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-slate-600">
          <tr>{head.map((h, i) => <th key={i} className="px-3 py-2 text-start font-semibold">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{children}</tbody>
      </table>
      {!hasRows && empty && <p className="p-6 text-center text-slate-500">{empty}</p>}
    </div>
  );
}

export function Badge({ children, tone = "slate" }: { children: ReactNode; tone?: "slate" | "green" | "red" | "amber" | "blue" }) {
  const tones = { slate: "bg-slate-100 text-slate-700", green: "bg-emerald-100 text-emerald-800", red: "bg-rose-100 text-rose-800", amber: "bg-amber-100 text-amber-800", blue: "bg-sky-100 text-sky-800" };
  return <span className={cx("inline-block rounded-full px-2 py-0.5 text-xs font-semibold", tones[tone])}>{children}</span>;
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: "good" | "bad" }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="text-sm text-slate-500">{label}</div>
      <div className={cx("num mt-1 text-2xl font-bold", tone === "good" && "text-emerald-700", tone === "bad" && "text-rose-700")}>{value}</div>
    </div>
  );
}

/** Big on-screen keypad for PINs and amounts on touch screens. */
export function Keypad({ onKey }: { onKey: (k: string) => void }) {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"];
  return (
    <div className="grid grid-cols-3 gap-2" dir="ltr">
      {keys.map((k) => (
        <button key={k} type="button" onClick={() => onKey(k)} className="h-16 rounded-xl border border-slate-200 bg-white text-2xl font-bold shadow-sm hover:bg-slate-50 active:bg-slate-100">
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
        <div key={t.id} className={cx("rounded-xl px-5 py-3 font-semibold text-white shadow-lg", t.kind === "ok" ? "bg-emerald-600" : "bg-rose-600")}>{t.text}</div>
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
          <Button variant={danger ? "danger" : "primary"} disabled={!reason.trim() || busy} onClick={async () => { setBusy(true); if (await onConfirm(reason)) onClose(); setBusy(false); }}>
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
