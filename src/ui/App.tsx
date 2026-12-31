import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { i18n } from "../i18n";
import { openBrowserDb } from "../adapters/browser-db";
import { backupNow, isTauri, openTauriDb } from "../adapters/tauri-db";
import { netLeave, netSetDevice, netStatus, TILL_NAME_KEY, type NetStatus } from "../adapters/tauri-net";
import { one } from "../core/db/types";
import { checkForUpdate } from "./updates";
import { registerDevice, touchDevice } from "../core/shop";
import type { PosContext } from "../core/context";
import { migrate } from "../core/db/migrate";
import { seedPermissions } from "../core/permissions";
import { systemClock } from "../core/util";
import { registry } from "../modules";
import { setPreviewHandler } from "../printing/printer";
import { Button, cx, errorText, Modal, Toasts } from "./components/kit";
import { Icon } from "./components/icons";
import { Guide, ShortcutSheet } from "./screens/Guide";
import { installKeyboard, topLayer, topScope, useHotkeys } from "./shortcuts";
import { CommandBox } from "./commands";
import { commandsIn, type Command } from "./keynav";
import { onSoundChange, play, setSoundEnabled, soundEnabled } from "./sound";
import { TourOverlay } from "./tour/Tour";
import { Audit } from "./screens/Audit";
import { Catalog } from "./screens/Catalog";
import { Checkout } from "./screens/Checkout";
import { Customers } from "./screens/Customers";
import { Inventory } from "./screens/Inventory";
import { Lock } from "./screens/Lock";
import { Reports } from "./screens/Reports";
import { Sales } from "./screens/Sales";
import { Settings } from "./screens/Settings";
import { Setup } from "./screens/Setup";
import { ShiftScreen } from "./screens/Shift";
import { StaffScreen } from "./screens/Staff";
import { Tables } from "./screens/Tables";
import { Queue } from "./screens/Queue";
import { Appointments } from "./screens/Appointments";
import { Suppliers } from "./screens/Suppliers";
import { Repairs } from "./screens/Repairs";
import { Quotes } from "./screens/Quotes";
import { Kitchen } from "./screens/Kitchen";
import { Preorders } from "./screens/Preorders";
import { Taxes } from "./screens/Taxes";
import { usePos, useCan, type Screen } from "./store";
import { installSyncTriggers } from "../core/sync/local";
import { useCloudSync } from "./cloud";
import { connectDisplay, publishExtras } from "./display";
import { isLive, promoLabel } from "../modules/promotions/engine";
import { listPromotions, listSlides, PROMOTIONS_KEY } from "../modules/promotions";
import { lineNames } from "../core/sales";
import { Marketing } from "./screens/Marketing";

/** Started once per page load: React's dev double effects must not open, migrate or register twice. */
let booting: Promise<{ ctx: PosContext; demo: boolean }> | null = null;
const boot = () => (booting ??= startUp());

async function startUp(): Promise<{ ctx: PosContext; demo: boolean }> {
  const demo = !isTauri();
  const net = demo ? null : await netStatus();
  const db = demo ? await openBrowserDb() : (await openTauriDb()).db;
  await migrate(db, registry);
  // Cloud sync notes changes through triggers; recreate them so tables added by an update are covered.
  await installSyncTriggers(db);
  // Modules added in an update bring new permissions; give them their default roles
  // (INSERT OR IGNORE, so choices the owner already made are kept).
  await seedPermissions(db, registry.all());
  const ctx: PosContext = { db, registry, clock: systemClock };
  if (net?.role === "client") {
    // A till paired to the main till: first start creates its own row there (own shift, own sale numbers).
    let deviceId = net.device_id;
    if (!deviceId || !(await one(db, "SELECT id FROM device WHERE id = ?", [deviceId]))) {
      deviceId = (await registerDevice(ctx, localStorage.getItem(TILL_NAME_KEY) || "Caisse")).id;
      await netSetDevice(deviceId);
    }
    ctx.deviceId = deviceId;
    await touchDevice(ctx, deviceId);
  }
  return { ctx, demo };
}

const BACKUP_EVERY_MS = 60 * 60 * 1000;

export function App() {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const ready = usePos((s) => s.ctx !== null);
  const shop = usePos((s) => s.shop);
  const user = usePos((s) => s.user);
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(installKeyboard, []);
  useCloudSync(ready && !!shop);
  useDisplayFeed(ready && !!shop);

  useEffect(() => {
    boot()
      .then(({ ctx, demo }) => usePos.getState().init(ctx, demo))
      .catch((e) => setError(String(e?.message ?? e)));
    setPreviewHandler((canvas) => setPreview(canvas.toDataURL()));
  }, []);

  // Quiet update check once the till is running; installing stays a choice in Settings.
  useEffect(() => {
    if (!ready || !shop || !isTauri()) return;
    const id = setTimeout(() => {
      checkForUpdate()
        .then((u) => u && usePos.getState().toast("ok", t("updates.toast", { version: u.version })))
        .catch(() => {}); // offline shops: nothing to say
    }, 15000);
    return () => clearTimeout(id);
  }, [ready, shop, t]);

  // Hourly local backup (desktop only).
  useEffect(() => {
    if (!ready || !shop || !isTauri()) return;
    const id = setInterval(() => {
      backupNow(usePos.getState().backupDir || null).catch((e) => console.error("backup failed", e));
    }, BACKUP_EVERY_MS);
    return () => clearInterval(id);
  }, [ready, shop]);

  if (error) return <BootError error={error} />;
  if (!ready) return <div className="flex h-full items-center justify-center text-slate-500">{t("app.loading")}</div>;

  return (
    <>
      {!shop ? <Setup /> : !user ? <Lock /> : <Shell />}
      {preview && (
        <Modal title={t("common.print")} onClose={() => setPreview(null)}>
          <div className="flex justify-center rounded-xl bg-surface p-4">
            <img src={preview} alt="receipt preview" className="w-[300px] animate-rise bg-white shadow-lg" />
          </div>
        </Modal>
      )}
      <Toasts />
      <TourOverlay />
    </>
  );
}

/** Keeps the customer screen's pictures, messages and running offers up to date. */
export function refreshDisplayFeed(): Promise<void> {
  const { ctx, modules, shop, user } = usePos.getState();
  if (!ctx || !shop) return Promise.resolve();
  const lang = (user?.language ?? shop.language) as "ar" | "fr";
  return Promise.all([listSlides(ctx.db), modules.has(PROMOTIONS_KEY) ? listPromotions(ctx.db) : Promise.resolve([])]).then(([slides, promos]) => {
    const now = new Date();
    const pick = (fr: string, ar: string) => (lang === "ar" ? ar || fr : fr || ar);
    publishExtras({
      slides: slides.map((s) => ({ image: s.image, text: pick(s.text_fr, s.text_ar) })),
      offers: promos.filter((p) => p.kind !== "coupon" && p.kind !== "birthday" && isLive(p, now)).map((p) => (lang === "ar" ? lineNames(promoLabel(p)).ar : lineNames(promoLabel(p)).fr)),
      seconds: 8,
    });
  }).catch(() => {});
}

function useDisplayFeed(on: boolean) {
  const lang = usePos((s) => s.user?.language ?? s.shop?.language);
  useEffect(() => {
    if (!on) return;
    connectDisplay(usePos);
    void refreshDisplayFeed();
    const id = setInterval(() => void refreshDisplayFeed(), 60_000);
    return () => clearInterval(id);
  }, [on, lang]);
}

/** Start-up failed. On a paired till the usual cause is the main till being off or unreachable. */
function BootError({ error }: { error: string }) {
  const { t } = useTranslation();
  const [net, setNet] = useState<NetStatus | null>(null);
  useEffect(() => { if (isTauri()) netStatus().then(setNet).catch(() => {}); }, []);
  const client = net?.role === "client";
  return (
    <div className="flex h-full items-center justify-center bg-surface p-8">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-sm ring-1 ring-line">
        <h1 className="text-xl font-bold">{client ? t("network.bootTitle") : t("errors.generic")}</h1>
        <p className="mt-2 text-muted">{client ? t("network.bootHint", { host: `${net.host}:${net.port}` }) : null}</p>
        <p className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{errorText(new Error(error))}</p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => location.reload()}>{t("network.retry")}</Button>
          {client && <Button variant="danger" onClick={async () => { await netLeave(); location.reload(); }}>{t("network.leave")}</Button>}
        </div>
      </div>
    </div>
  );
}

const NAV: { screen: Screen; action?: Parameters<typeof useCan>[0]; module?: string }[] = [
  { screen: "checkout" },
  { screen: "tables", module: "tables" },
  { screen: "queue", module: "queue" },
  { screen: "appointments", module: "appointments" },
  { screen: "repairs", action: "repairs.manage", module: "repairs" },
  { screen: "quotes", action: "quotes.manage", module: "quotes" },
  { screen: "kitchen", action: "kitchen.use", module: "kitchen" },
  { screen: "preorders", action: "preorders.manage", module: "preorders" },
  { screen: "sales" },
  { screen: "shift" },
  { screen: "customers" },
  { screen: "marketing", action: "promotions.manage", module: "promotions" },
  { screen: "catalog", action: "catalog.manage" },
  { screen: "inventory", module: "inventory" },
  { screen: "suppliers", action: "suppliers.manage", module: "suppliers" },
  { screen: "staff", action: "staff.manage" },
  { screen: "reports", action: "reports.view" },
  { screen: "taxes", action: "taxes.view", module: "taxes" },
  { screen: "settings", action: "settings.manage" },
  { screen: "audit", action: "audit.view" },
];

function useAllowedScreens(): Screen[] {
  const perms = usePos((s) => s.permissions);
  const owner = usePos((s) => s.user?.role === "owner");
  const modules = usePos((s) => s.modules);
  return NAV.filter((n) => (!n.module || modules.has(n.module)) && (!n.action || owner || perms[n.action])).map((n) => n.screen);
}

function NavButton({ screen, index }: { screen: Screen; index?: number }) {
  const { t } = useTranslation();
  const current = usePos((s) => s.screen);
  const active = current === screen;
  const ref = useRef<HTMLButtonElement>(null);
  // Screens opened by a shortcut or a lesson: show their button in a scrolled menu.
  useEffect(() => { if (active) ref.current?.scrollIntoView({ block: "nearest" }); }, [active]);
  return (
    <button
      ref={ref}
      data-tour={`nav-${screen}`}
      onClick={() => { play("tap"); usePos.getState().go(screen); }}
      title={index !== undefined && index < 10 ? `Ctrl+${(index + 1) % 10}` : undefined}
      className={cx(
        "relative flex w-full shrink-0 flex-col items-center gap-1 rounded-xl px-1 py-2 text-[11px] font-semibold transition-colors",
        active ? "bg-white/10 text-white" : "text-slate-400 hover:bg-white/5 hover:text-slate-200",
      )}
    >
      {active && <span className="absolute inset-y-2 start-0 w-1 rounded-full bg-brand-500" />}
      <Icon name={screen} className="size-[22px]" />
      {t(`nav.${screen}`)}
    </button>
  );
}

/** An error in one screen shows a message there; the menu and the other screens keep working. */
class ScreenBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <h2 className="text-2xl font-bold">{i18n.t("errors.generic")}</h2>
        <p className="max-w-lg text-sm text-muted" dir="auto">{errorText(this.state.error)}</p>
        <Button variant="primary" size="lg" onClick={() => this.setState({ error: null })}>{i18n.t("network.retry")}</Button>
      </div>
    );
  }
}

function Shell() {
  const { t } = useTranslation();
  const screen = usePos((s) => s.screen);
  const user = usePos((s) => s.user)!;
  const demo = usePos((s) => s.demo);
  const allowed = useAllowedScreens();
  const [help, setHelp] = useState(false);
  const [commands, setCommands] = useState<{ list: Command[]; dialog: boolean } | null>(null);
  const goBy = (d: number) => usePos.getState().go(allowed[(allowed.indexOf(screen) + d + allowed.length) % allowed.length]!);
  const [sound, setSound] = useState(soundEnabled());
  useEffect(() => onSoundChange(setSound), []);

  useHotkeys([
    ...allowed.slice(0, 10).map((s, i) => ({ keys: `Mod+${(i + 1) % 10}`, run: () => usePos.getState().go(s) })),
    { keys: "Mod+PageDown", run: () => goBy(1) },
    { keys: "Mod+PageUp", run: () => goBy(-1) },
    { keys: "F1", run: () => setHelp(true), anywhere: !help },
    // The buttons are read before the box opens, from whatever is on top.
    { keys: "Mod+k", run: () => { if (!commands) setCommands({ list: commandsIn(topScope()), dialog: topLayer() > 0 }); }, anywhere: true },
    { keys: "Mod+m", run: () => setSoundEnabled(!soundEnabled()) },
    { keys: "Mod+l", run: () => usePos.getState().logout() },
  ]);

  return (
    <div className="flex h-full">
      <nav className="flex w-[84px] shrink-0 flex-col bg-ink">
        {/* A long menu scrolls by itself; the page beside it stays put. */}
        <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain p-2">
          {allowed.map((s, i) => <NavButton key={s} screen={s} index={i} />)}
          <div className="my-1 h-px shrink-0 bg-white/10" />
          <NavButton screen="guide" />
        </div>
        <div className="shrink-0 space-y-0.5 border-t border-white/10 px-2 py-1.5">
          <SideIcon icon="search" label="Ctrl+K" title={t("commands.title")} onClick={() => setCommands({ list: commandsIn(topScope()), dialog: false })} />
          <SideIcon tour="nav-shortcuts" icon="keyboard" label={t("shortcuts.short")} onClick={() => setHelp(true)} />
          <SideIcon tour="nav-sound" icon={sound ? "sound" : "mute"} label={sound ? t("sound.on") : t("sound.off")} onClick={() => setSoundEnabled(!sound)} />
          <SideIcon icon="lock" label={user.name} onClick={() => usePos.getState().logout()} title={t("nav.lock")} />
        </div>
      </nav>
      <main className="flex min-w-0 flex-1 flex-col">
        {demo && <div className="bg-brass-soft px-4 py-1 text-center text-xs text-brass">{t("app.demo")}</div>}
        <div key={screen} data-screen={screen} className="min-h-0 flex-1 animate-fade">
          <ScreenBoundary>
            {screen === "checkout" && <Checkout />}
            {screen === "tables" && <Tables />}
            {screen === "queue" && <Queue />}
            {screen === "appointments" && <Appointments />}
            {screen === "sales" && <Sales />}
            {screen === "shift" && <ShiftScreen />}
            {screen === "customers" && <Customers />}
            {screen === "marketing" && <Marketing />}
            {screen === "catalog" && <Catalog />}
            {screen === "inventory" && <Inventory />}
            {screen === "suppliers" && <Suppliers />}
            {screen === "repairs" && <Repairs />}
            {screen === "quotes" && <Quotes />}
            {screen === "kitchen" && <Kitchen />}
            {screen === "preorders" && <Preorders />}
            {screen === "staff" && <StaffScreen />}
            {screen === "reports" && <Reports />}
            {screen === "taxes" && <Taxes />}
            {screen === "settings" && <Settings />}
            {screen === "audit" && <Audit />}
            {screen === "guide" && <Guide />}
          </ScreenBoundary>
        </div>
      </main>
      {commands && (
        <CommandBox
          commands={commands.list}
          screens={commands.dialog ? [] : [...allowed, "guide" as const]}
          onClose={() => setCommands(null)}
        />
      )}
      {help && (
        <Modal wide title={t("shortcuts.title")} onClose={() => setHelp(false)}>
          <ShortcutSheet />
        </Modal>
      )}
    </div>
  );
}

function SideIcon({ icon, label, onClick, title, tour }: { icon: string; label: string; onClick: () => void; title?: string; tour?: string }) {
  return (
    <button data-tour={tour} title={title ?? label} onClick={() => { play("tap"); onClick(); }} className="flex w-full flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] text-slate-400 transition-colors hover:bg-white/5 hover:text-slate-200">
      <Icon name={icon} className="size-5" />
      <span className="w-full truncate">{label}</span>
    </button>
  );
}
