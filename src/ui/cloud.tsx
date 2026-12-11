/**
 * Cloud sync in the app: the Settings card, joining a shop from the setup
 * screen, and the quiet background sync (every minute while linked).
 */
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { netStatus } from "../adapters/tauri-net";
import { isTauri } from "../adapters/tauri-db";
import {
  cloudClient, cloudStatus, connectThisShop, disconnect, joinShop, resolveServer, runSync, setCloudServer, getCloudSettings,
} from "../core/sync/cloud";
import { listConflicts, pendingCount } from "../core/sync/local";
import type { CloudServer, CloudShop, LicenceStatus, SupabaseClient } from "../core/sync/supabase";
import { PosError } from "../core/util";
import { attempt, Badge, Button, Card, errorText, Field, fmtDateTime, Input } from "./components/kit";
import { Icon } from "./components/icons";
import { ctx, usePos } from "./store";

const BUILT_IN: Partial<CloudServer> = {
  url: import.meta.env.VITE_SUPABASE_URL,
  anonKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
};
const EVERY_MS = 60_000;

async function client(): Promise<SupabaseClient | null> {
  const server = resolveServer(await getCloudSettings(ctx()), BUILT_IN);
  return server ? cloudClient(ctx(), server) : null;
}

/** Tills on a shop's local network share the main till's database; only the main till syncs. */
async function isNetworkClient(): Promise<boolean> {
  if (!isTauri()) return false;
  return (await netStatus().catch(() => null))?.role === "client";
}

let running: Promise<unknown> | null = null;
/** One round at a time; the Settings button and the timer share it. */
function syncNow(): Promise<unknown> {
  return (running ??= (async () => {
    try {
      const c = await client();
      if (!c) return;
      const report = await runSync(ctx(), c);
      if (report.applied) await usePos.getState().refresh();
      return report;
    } finally {
      running = null;
    }
  })());
}

/** Background sync while the till runs. Errors stay quiet here; Settings shows the last one. */
export function useCloudSync(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let stop = false;
    const tick = async () => {
      if (stop || (await isNetworkClient())) return;
      const s = await getCloudSettings(ctx()).catch(() => null);
      if (s?.linked && s.session) await syncNow().catch(() => {});
    };
    const first = setTimeout(tick, 5_000);
    const id = setInterval(tick, EVERY_MS);
    const online = () => void tick();
    window.addEventListener("online", online);
    return () => { stop = true; clearTimeout(first); clearInterval(id); window.removeEventListener("online", online); };
  }, [enabled]);
}

function SignInForm({ onDone, allowSignUp }: { onDone: () => void; allowSignUp: boolean }) {
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async (kind: "in" | "up") => {
    setBusy(true);
    await attempt(async () => {
      const c = (await client())!;
      if (kind === "in") await c.signIn(email, password);
      else if ((await c.signUp(email, password)) === "confirm_email") {
        usePos.getState().toast("ok", t("cloud.confirmEmail"));
        return;
      }
      onDone();
    });
    setBusy(false);
  };
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void go("in"); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("cloud.email")}><Input dir="ltr" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label={t("cloud.password")}><Input dir="ltr" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={busy || !email.includes("@") || password.length < 6} data-tour="cloud-signin">{t("cloud.signIn")}</Button>
        {allowSignUp && <Button type="button" disabled={busy || !email.includes("@") || password.length < 6} onClick={() => go("up")}>{t("cloud.signUp")}</Button>}
      </div>
    </form>
  );
}

function ServerForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t("cloud.noServer")}</p>
      <Field label={t("cloud.serverUrl")}><Input dir="ltr" placeholder="https://xxxx.supabase.co" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
      <Field label={t("cloud.anonKey")}><Input dir="ltr" value={key} onChange={(e) => setKey(e.target.value)} /></Field>
      <Button variant="primary" disabled={!url || !key} onClick={async () => { if (await attempt(() => setCloudServer(ctx(), { url, anonKey: key }), t("common.saved"))) onDone(); }}>
        {t("common.save")}
      </Button>
    </div>
  );
}

/** 31/12/2027: a licence end date needs the year. */
function dayText(iso: string) {
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

function licenceText(t: TFunction, l: LicenceStatus | null | undefined) {
  if (l === undefined) return null;
  if (!l || new Date(l.expires_at).getTime() < Date.now()) return <Badge tone="red">{t("cloud.licenceNone")}</Badge>;
  return <Badge tone="green">{t("cloud.licenceUntil", { date: dayText(l.expires_at), used: l.devices, max: l.max_devices })}</Badge>;
}

export function CloudSettings() {
  const { t } = useTranslation();
  const [tick, setTick] = useState(0);
  const reload = () => setTick((n) => n + 1);
  const [info, setInfo] = useState<Awaited<ReturnType<typeof load>> | null>(null);
  const [licence, setLicence] = useState<LicenceStatus | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [lan, setLan] = useState(false);

  async function load() {
    const status = await cloudStatus(ctx());
    const server = resolveServer(status.settings, BUILT_IN);
    return { ...status, server, pending: await pendingCount(ctx().db), conflicts: (await listConflicts(ctx().db)).length };
  }
  useEffect(() => { void isNetworkClient().then(setLan); }, []);
  useEffect(() => {
    let alive = true;
    void load().then((d) => {
      if (!alive) return;
      setInfo(d);
      if (d.settings.linked && d.settings.shopId && d.settings.session) {
        void client().then((c) => c?.licence(d.settings.shopId!)).then((l) => alive && setLicence(l ?? null)).catch(() => alive && setLicence(undefined));
      }
    });
    return () => { alive = false; };
  }, [tick]);

  if (lan) return null;
  if (!info) return <Card tour="settings-cloud" title={t("cloud.title")}><div className="h-24" /></Card>;
  const { settings, state, server } = info;
  const shopId = usePos.getState().shop?.id ?? "";

  let body;
  if (!server) {
    body = <ServerForm onDone={reload} />;
  } else if (!settings.session) {
    body = (
      <div className="space-y-3">
        <p className="text-sm text-muted">{t("cloud.intro")}</p>
        <SignInForm onDone={reload} allowSignUp />
      </div>
    );
  } else if (!settings.linked) {
    body = (
      <div className="space-y-3">
        <p className="text-sm">{t("cloud.signedInAs", { email: settings.session.email })}</p>
        <p className="text-sm text-muted">{t("cloud.connectHint")}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" data-tour="cloud-connect" disabled={busy} onClick={async () => {
            setBusy(true);
            await attempt(async () => {
              const r = await connectThisShop(ctx(), (await client())!);
              usePos.getState().toast("ok", t("cloud.connected", { n: r.pushed }));
            });
            setBusy(false);
            reload();
          }}>{busy ? t("cloud.syncing") : t("cloud.connect")}</Button>
          <Button variant="ghost" onClick={async () => { await (await client())?.signOut(); reload(); }}>{t("cloud.signOut")}</Button>
        </div>
      </div>
    );
  } else {
    const inactive = state.last_error === "licence_inactive" || licence === null;
    body = (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>{t("cloud.signedInAs", { email: settings.session.email })}</span>
          {licenceText(t, licence)}
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted">{t("cloud.lastSync")}</dt>
          <dd className="num">{state.last_sync_at ? fmtDateTime(state.last_sync_at) : "—"}</dd>
          <dt className="text-muted">{t("cloud.pending")}</dt>
          <dd className="num">{info.pending}</dd>
          {info.conflicts > 0 && <><dt className="text-muted">{t("cloud.conflicts")}</dt><dd className="num text-rose-700">{info.conflicts}</dd></>}
        </dl>
        {state.last_error && !inactive && <p className="rounded-lg bg-rose-50 p-2 text-sm text-rose-800">{errorText(new PosError(state.last_error))}</p>}
        {inactive && (
          <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            <p>{t("cloud.needLicence")}</p>
            <p className="mt-1 flex items-center gap-2"><span className="text-muted">{t("cloud.shopId")}</span><bdi dir="ltr" className="select-all font-mono text-xs">{shopId}</bdi></p>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" data-tour="cloud-sync" disabled={busy} onClick={async () => {
            setBusy(true);
            await attempt(syncNow, t("cloud.synced"));
            setBusy(false);
            reload();
          }}><Icon name="refresh" className="size-4" /> {busy ? t("cloud.syncing") : t("cloud.syncNow")}</Button>
          <Button variant="ghost" onClick={async () => {
            if (!window.confirm(t("cloud.disconnectConfirm"))) return;
            await attempt(async () => disconnect(ctx(), (await client()) ?? undefined), t("cloud.disconnected"));
            reload();
          }}>{t("cloud.disconnect")}</Button>
        </div>
      </div>
    );
  }
  return (
    <Card tour="settings-cloud" title={<span className="flex items-center gap-2"><Icon name="cloud" className="size-5" /> {t("cloud.title")}</span>}>
      <div key={tick}>{body}</div>
    </Card>
  );
}

/** Setup screen: take a shop that is already in the cloud onto this PC. */
export function JoinFromCloud({ onCancel }: { onCancel: () => void }) {
  const { t, i18n } = useTranslation();
  const [step, setStep] = useState<"server" | "signin" | "pick">("signin");
  const [shops, setShops] = useState<CloudShop[] | null>(null);
  const [picked, setPicked] = useState<string>("");
  const [name, setName] = useState(i18n.language === "ar" ? "الصندوق 2" : "Caisse 2");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void getCloudSettings(ctx()).then((s) => {
      if (!resolveServer(s, BUILT_IN)) setStep("server");
      else if (s.session) void listShops();
    });
  }, []);

  async function listShops() {
    await attempt(async () => {
      const list = await (await client())!.myShops();
      setShops(list);
      setPicked(list[0]?.id ?? "");
      setStep("pick");
    });
  }

  return (
    <div className="space-y-4" data-tour="cloud-join">
      <div>
        <h2 className="text-xl font-bold">{t("cloud.joinTitle")}</h2>
        <p className="text-sm text-muted">{t("cloud.joinHint")}</p>
      </div>
      {step === "server" && <ServerForm onDone={() => setStep("signin")} />}
      {step === "signin" && <SignInForm allowSignUp={false} onDone={listShops} />}
      {step === "pick" && shops && (
        <div className="space-y-3">
          {shops.length === 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t("cloud.noShops")}</p>}
          <div className="grid gap-2">
            {shops.map((s) => (
              <button key={s.id} onClick={() => setPicked(s.id)} className={`rounded-xl border-2 p-3 text-start ${picked === s.id ? "border-brand-600 bg-brand-50" : "border-line"}`}>
                <div className="font-semibold">{s.name}</div>
                <div className="text-sm text-muted">{t(`setup.types.${s.business_type}`)} · {licenceText(t, s.expires_at ? { plan: "", expires_at: s.expires_at, max_devices: s.max_devices ?? 1, devices: s.devices } : null)}</div>
              </button>
            ))}
          </div>
          <Field label={t("cloud.tillName")}><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Button variant="primary" size="lg" className="w-full" disabled={!picked || busy} onClick={async () => {
            setBusy(true);
            const ok = await attempt(async () => joinShop(ctx(), (await client())!, picked, name));
            setBusy(false);
            if (ok) await usePos.getState().refresh();
          }}>{busy ? t("cloud.downloading") : t("cloud.join")}</Button>
        </div>
      )}
      <Button variant="ghost" onClick={onCancel}>{t("common.back")}</Button>
    </div>
  );
}
