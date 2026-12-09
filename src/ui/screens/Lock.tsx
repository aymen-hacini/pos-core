import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { listLoginStaff, login, type Staff } from "../../core/staff";
import { cx, Keypad, useLoad } from "../components/kit";
import { ctx, usePos } from "../store";

export function Lock() {
  const { t } = useTranslation();
  const shop = usePos((s) => s.shop)!;
  const [staff] = useLoad(() => listLoginStaff(ctx()), []);
  const [picked, setPicked] = useState<Staff | null>(null);
  const [pin, setPin] = useState("");
  const [wrong, setWrong] = useState(false);

  useEffect(() => {
    if (staff?.length === 1) setPicked(staff[0]!);
  }, [staff]);

  const press = async (k: string) => {
    setWrong(false);
    if (k === "C") return setPin("");
    if (k === "⌫") return setPin((p) => p.slice(0, -1));
    const next = (pin + k).slice(0, 6);
    setPin(next);
    if (picked && next.length >= 4) {
      try {
        const user = await login(ctx(), picked.id, next);
        await usePos.getState().login(user);
      } catch {
        // PINs can be 4 to 6 digits: keep the digits so longer PINs can continue.
        setWrong(true);
        if (next.length === 6) setPin("");
      }
    }
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      // AZERTY keyboards send "&é\"'(" on the top row without Shift; read the physical key instead.
      const digit = /^(Digit|Numpad)(\d)$/.exec(e.code)?.[2] ?? (/^\d$/.test(e.key) ? e.key : null);
      if (digit) void press(digit);
      else if (e.key === "Backspace") void press("⌫");
      else if (e.key === "Escape") void press("C");
      else if (e.key === "Enter" && pin.length >= 4) { setWrong(true); setPin(""); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  return (
    <div className="flex h-full items-center justify-center bg-gradient-to-br from-slate-900 to-brand-800 p-6">
      <div className="w-full max-w-3xl">
        <h1 className="mb-1 text-center text-3xl font-bold text-white">{shop.name}</h1>
        <p className="mb-6 text-center text-slate-300">{picked ? t("lock.enterPin") : t("lock.title")}</p>
        <div className="grid gap-6 rounded-2xl bg-white/95 p-6 shadow-2xl md:grid-cols-2">
          <div className="grid max-h-96 auto-rows-min grid-cols-2 gap-2 overflow-y-auto">
            {staff?.map((s) => (
              <button key={s.id} onClick={() => { setPicked(s); setPin(""); setWrong(false); }} className={cx("rounded-xl p-4 text-start transition-all", picked?.id === s.id ? "bg-brand-50 ring-2 ring-brand-600" : "ring-1 ring-line hover:bg-surface")}>
                <div className="mb-2 size-8 rounded-full" style={{ background: s.color }} />
                <div className="font-bold">{s.name}</div>
                <div className="text-xs text-muted">{t(`staff.roles.${s.role}`)}</div>
              </button>
            ))}
          </div>
          <div className={cx(!picked && "pointer-events-none opacity-40")}>
            <div className="mb-3 flex h-14 items-center justify-center gap-3" dir="ltr">
              {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
                <span key={i} className={cx("size-4 rounded-full", i < pin.length ? "bg-brand-600" : "bg-line")} />
              ))}
            </div>
            {wrong && <p className="mb-2 text-center font-semibold text-rose-600">{t("lock.wrong")}</p>}
            <Keypad onKey={(k) => void press(k)} />
          </div>
        </div>
      </div>
    </div>
  );
}
