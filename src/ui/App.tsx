import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { openBrowserDb } from "../adapters/browser-db";
import { backupNow, isTauri, openTauriDb } from "../adapters/tauri-db";
import type { PosContext } from "../core/context";
import { migrate } from "../core/db/migrate";
import { systemClock } from "../core/util";
import { registry } from "../modules";
import { setPreviewHandler } from "../printing/printer";
import { Button, cx, Modal, Toasts } from "./components/kit";
import { Audit } from "./screens/Audit";
import { Catalog } from "./screens/Catalog";
import { Checkout } from "./screens/Checkout";
import { Customers } from "./screens/Customers";
import { Lock } from "./screens/Lock";
import { Reports } from "./screens/Reports";
import { Sales } from "./screens/Sales";
import { Settings } from "./screens/Settings";
import { Setup } from "./screens/Setup";
import { ShiftScreen } from "./screens/Shift";
import { StaffScreen } from "./screens/Staff";
import { usePos, useCan, type Screen } from "./store";

async function boot(): Promise<{ ctx: PosContext; demo: boolean }> {
  const demo = !isTauri();
  const db = demo ? await openBrowserDb() : (await openTauriDb()).db;
  await migrate(db, registry);
  return { ctx: { db, registry, clock: systemClock }, demo };
}

const BACKUP_EVERY_MS = 60 * 60 * 1000;

export function App() {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const ready = usePos((s) => s.ctx !== null);
  const shop = usePos((s) => s.shop);
  const user = usePos((s) => s.user);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    boot()
      .then(({ ctx, demo }) => usePos.getState().init(ctx, demo))
      .catch((e) => setError(String(e?.message ?? e)));
    setPreviewHandler((canvas) => setPreview(canvas.toDataURL()));
  }, []);

  // Hourly local backup (desktop only).
  useEffect(() => {
    if (!ready || !shop || !isTauri()) return;
    const id = setInterval(() => {
      backupNow(usePos.getState().backupDir || null).catch((e) => console.error("backup failed", e));
    }, BACKUP_EVERY_MS);
    return () => clearInterval(id);
  }, [ready, shop]);

  if (error) return <div className="p-8 text-rose-700">{error}</div>;
  if (!ready) return <div className="flex h-full items-center justify-center text-slate-500">{t("app.loading")}</div>;

  return (
    <>
      {!shop ? <Setup /> : !user ? <Lock /> : <Shell />}
      {preview && (
        <Modal title={t("common.print")} onClose={() => setPreview(null)}>
          <div className="flex justify-center bg-slate-100 p-3">
            <img src={preview} alt="receipt preview" className="w-[300px] bg-white shadow" />
          </div>
        </Modal>
      )}
      <Toasts />
    </>
  );
}

const NAV: { screen: Screen; icon: string; action?: Parameters<typeof useCan>[0] }[] = [
  { screen: "checkout", icon: "🛒" },
  { screen: "sales", icon: "🧾" },
  { screen: "shift", icon: "💵" },
  { screen: "customers", icon: "👥" },
  { screen: "catalog", icon: "✂️", action: "catalog.manage" },
  { screen: "staff", icon: "🧑‍🔧", action: "staff.manage" },
  { screen: "reports", icon: "📊", action: "reports.view" },
  { screen: "settings", icon: "⚙️", action: "settings.manage" },
  { screen: "audit", icon: "🛡️", action: "audit.view" },
];

function NavButton({ screen, icon, action }: (typeof NAV)[number]) {
  const { t } = useTranslation();
  const current = usePos((s) => s.screen);
  const allowed = useCan(action ?? "sale.create") || !action;
  if (!allowed) return null;
  return (
    <button
      onClick={() => usePos.getState().go(screen)}
      className={cx(
        "flex w-full flex-col items-center gap-0.5 rounded-xl px-1 py-2 text-xs font-semibold",
        current === screen ? "bg-brand-600 text-white" : "text-slate-300 hover:bg-slate-800",
      )}
    >
      <span className="text-xl leading-none">{icon}</span>
      {t(`nav.${screen}`)}
    </button>
  );
}

function Shell() {
  const { t } = useTranslation();
  const screen = usePos((s) => s.screen);
  const user = usePos((s) => s.user)!;
  const demo = usePos((s) => s.demo);
  return (
    <div className="flex h-full">
      <nav className="flex w-24 shrink-0 flex-col gap-1 bg-slate-900 p-2">
        {NAV.map((n) => <NavButton key={n.screen} {...n} />)}
        <div className="mt-auto space-y-1 text-center">
          <div className="truncate px-1 text-xs text-slate-400" title={user.name}>{user.name}</div>
          <Button variant="ghost" size="sm" className="w-full text-slate-200 hover:bg-slate-800" onClick={() => usePos.getState().logout()}>
            🔒 {t("nav.lock")}
          </Button>
        </div>
      </nav>
      <main className="min-w-0 flex-1">
        {demo && <div className="bg-amber-100 px-4 py-1 text-center text-xs text-amber-900">{t("app.demo")}</div>}
        <div className={demo ? "h-[calc(100%-24px)]" : "h-full"}>
          {screen === "checkout" && <Checkout />}
          {screen === "sales" && <Sales />}
          {screen === "shift" && <ShiftScreen />}
          {screen === "customers" && <Customers />}
          {screen === "catalog" && <Catalog />}
          {screen === "staff" && <StaffScreen />}
          {screen === "reports" && <Reports />}
          {screen === "settings" && <Settings />}
          {screen === "audit" && <Audit />}
        </div>
      </main>
    </div>
  );
}
