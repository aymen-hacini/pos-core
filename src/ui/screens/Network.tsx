import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { isTauri } from "../../adapters/tauri-db";
import { DEFAULT_PORT, netCode, netForget, netJoin, netLeave, netShare, netStatus, TILL_NAME_KEY, type NetStatus } from "../../adapters/tauri-net";
import { listDevices } from "../../core/shop";
import { attempt, Badge, Button, Card, Field, fmtDateTime, Input, Modal, useLoad } from "../components/kit";
import { Icon } from "../components/icons";
import { ctx } from "../store";
import { checkForUpdate, type Available } from "../updates";

/**
 * Settings card: this computer is the main till (shares its data), a till paired
 * to the main till, or on its own. Desktop only: the browser demo has no network.
 */
export function NetworkSettings() {
  const { t } = useTranslation();
  const [net, setNet] = useState<NetStatus | null>(null);
  const [joining, setJoining] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const reload = () => { if (isTauri()) netStatus().then(setNet).catch(() => {}); };
  useEffect(reload, []);
  const [devices, reloadDevices] = useLoad(() => listDevices(ctx()), []);

  if (!isTauri() || !net) {
    return (
      <Card tour="settings-network" title={t("network.title")}>
        <p className="text-sm text-muted">{t("network.desktopOnly")}</p>
      </Card>
    );
  }

  if (net.role === "client") {
    const me = devices?.find((d) => d.id === net.device_id);
    return (
      <Card tour="settings-network" title={t("network.title")}>
        <div className="space-y-3">
          <div className="flex items-center gap-2"><Badge tone="green">{t("network.connected")}</Badge><span className="num text-sm" dir="ltr">{net.host}:{net.port}</span></div>
          <p className="text-sm text-muted">{t("network.clientHint", { name: me ? `${me.name} (${me.code})` : "…" })}</p>
          <TwoStep label={t("network.leave")} confirm={t("network.leaveConfirm")} onConfirm={async () => { if (await attempt(netLeave)) location.reload(); }} />
        </div>
      </Card>
    );
  }

  const others = (devices ?? []).filter((d) => !d.is_primary);
  return (
    <Card tour="settings-network" title={t("network.title")}>
      <div className="space-y-4">
        <p className="text-sm text-muted">{t("network.hint")}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant={net.sharing ? "secondary" : "primary"} onClick={async () => {
            if (await attempt(() => netShare(!net.sharing), net.sharing ? undefined : t("network.sharingOn"))) reload();
            else reload();
          }}>
            <Icon name={net.sharing ? "unplug" : "wifi"} className="size-4" /> {net.sharing ? t("network.stopSharing") : t("network.share")}
          </Button>
          {!net.sharing && <Button onClick={() => setJoining(true)}>{t("network.join")}</Button>}
        </div>
        {net.error && <p className="text-sm text-rose-700">{t("errors.port_in_use", { port: net.port })}</p>}
        {net.sharing && (
          <div className="space-y-3 rounded-xl bg-surface p-3">
            <div>
              <div className="text-xs font-semibold text-muted">{t("network.address")}</div>
              <div className="num text-lg font-bold" dir="ltr">{net.addresses.length ? net.addresses.join("  ·  ") : "—"} <span className="text-muted">: {net.port}</span></div>
            </div>
            <Button variant="primary" onClick={async () => { let c = ""; if (await attempt(async () => { c = await netCode(); })) setCode(c); }}>
              <Icon name="plus" className="size-4" /> {t("network.addTill")}
            </Button>
            <div>
              <div className="mb-1 text-xs font-semibold text-muted">{t("network.tills")}</div>
              {net.peers.length === 0 ? <p className="text-sm text-muted">{t("network.noTills")}</p> : (
                <ul className="divide-y divide-line">
                  {net.peers.map((p) => {
                    const row = others.find((d) => d.name === p.name);
                    return (
                      <li key={p.id} className="flex items-center justify-between gap-2 py-1.5">
                        <span className="font-semibold">{p.name}{row && <span className="ms-1 text-muted">({row.code})</span>}</span>
                        <span className="text-xs text-muted">{row?.last_seen_at ? t("network.lastSeen", { when: fmtDateTime(row.last_seen_at) }) : t("network.pairedOn", { when: fmtDateTime(new Date(p.paired_at * 1000).toISOString()) })}</span>
                        <TwoStep size="sm" label={t("network.forget")} confirm={t("network.forgetConfirm", { name: p.name })} onConfirm={async () => {
                          if (await attempt(() => netForget(p.id))) { reload(); reloadDevices(); }
                        }} />
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
      {code && <CodeDialog code={code} onClose={() => { setCode(null); reload(); reloadDevices(); }} addresses={net.addresses} port={net.port} />}
      {joining && <JoinDialog onClose={() => setJoining(false)} />}
    </Card>
  );
}

function CodeDialog({ code, addresses, port, onClose }: { code: string; addresses: string[]; port: number; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal title={t("network.addTill")} onClose={onClose}>
      <div className="space-y-4 text-center">
        <p className="text-muted">{t("network.codeHint")}</p>
        <div className="num text-sm text-muted" dir="ltr">{addresses[0] ?? "—"} : {port}</div>
        <div className="num text-5xl font-bold tracking-[.3em]" dir="ltr">{code.slice(0, 3)} {code.slice(3)}</div>
        <p className="text-xs text-muted">{t("network.codeExpires")}</p>
        <Button variant="primary" onClick={onClose}>{t("common.close")}</Button>
      </div>
    </Modal>
  );
}

function JoinDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [host, setHost] = useState("");
  const [port, setPort] = useState(String(DEFAULT_PORT));
  const [code, setCode] = useState("");
  const [name, setName] = useState(t("network.defaultName"));
  const [busy, setBusy] = useState(false);
  const ok = host.trim() && /^\d{6}$/.test(code.replace(/\s/g, "")) && name.trim();
  return (
    <Modal title={t("network.join")} onClose={onClose}>
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        if (!ok || busy) return;
        setBusy(true);
        localStorage.setItem(TILL_NAME_KEY, name.trim());
        const done = await attempt(() => netJoin(host.trim(), Number(port) || DEFAULT_PORT, code.replace(/\s/g, ""), name.trim()));
        setBusy(false);
        if (done) location.reload();
      }}>
        <p className="text-sm text-muted">{t("network.joinHint")}</p>
        <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">{t("network.joinWarning")}</p>
        <div className="grid grid-cols-[1fr_7rem] gap-2">
          <Field label={t("network.address")}><Input autoFocus dir="ltr" placeholder="192.168.1.10" value={host} onChange={(e) => setHost(e.target.value)} /></Field>
          <Field label={t("network.port")}><Input dir="ltr" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} /></Field>
        </div>
        <Field label={t("network.code")}><Input dir="ltr" inputMode="numeric" className="num text-center text-2xl tracking-[.3em]" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} /></Field>
        <Field label={t("network.tillName")}><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={!ok || busy}>{t("network.connect")}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** A button that asks once more in place (no system dialog, which the desktop webview may not show). */
function TwoStep({ label, confirm, onConfirm, size }: { label: string; confirm: string; onConfirm: () => void; size?: "sm" }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const id = setTimeout(() => setArmed(false), 5000); return () => clearTimeout(id); }, [armed]);
  return armed
    ? <Button size={size} variant="danger" title={confirm} onClick={() => { setArmed(false); onConfirm(); }}>{confirm}</Button>
    : <Button size={size} variant={size ? "ghost" : "danger"} onClick={() => setArmed(true)}>{label}</Button>;
}

/** Settings card: app version, check for an update, install it (restarts the app). */
export function UpdateSettings() {
  const { t } = useTranslation();
  const [version, setVersion] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "checking" | "none" } | { kind: "found"; update: Available } | { kind: "installing"; pct: number }>({ kind: "idle" });
  useEffect(() => { if (isTauri()) import("@tauri-apps/api/app").then((m) => m.getVersion()).then(setVersion).catch(() => {}); }, []);
  return (
    <Card tour="settings-updates" title={t("updates.title")}>
      <div className="space-y-3">
        <p className="text-sm text-muted">{isTauri() ? t("updates.current", { version: version || "…" }) : t("network.desktopOnly")}</p>
        {state.kind === "found" && (
          <div className="rounded-xl bg-brand-50 p-3">
            <div className="font-bold">{t("updates.available", { version: state.update.version })}</div>
            {state.update.notes && <p className="mt-1 whitespace-pre-line text-sm text-muted">{state.update.notes}</p>}
            <p className="mt-2 text-sm">{t("updates.restartHint")}</p>
          </div>
        )}
        {state.kind === "none" && <p className="text-sm text-emerald-700">{t("updates.upToDate")}</p>}
        {state.kind === "installing" && (
          <div className="h-2 overflow-hidden rounded bg-surface"><div className="h-2 bg-brand-500 transition-[width]" style={{ width: `${state.pct}%` }} /></div>
        )}
        <div className="flex gap-2">
          <Button disabled={!isTauri() || state.kind === "checking" || state.kind === "installing"} onClick={async () => {
            setState({ kind: "checking" });
            let found: Available | null = null;
            const ok = await attempt(async () => { found = await checkForUpdate(); });
            setState(!ok ? { kind: "idle" } : found ? { kind: "found", update: found } : { kind: "none" });
          }}>{state.kind === "checking" ? t("updates.checking") : t("updates.check")}</Button>
          {state.kind === "found" && (
            <Button variant="primary" onClick={async () => {
              const u = state.update;
              setState({ kind: "installing", pct: 0 });
              if (!(await attempt(() => u.install((pct) => setState({ kind: "installing", pct }))))) setState({ kind: "found", update: u });
            }}>{t("updates.install")}</Button>
          )}
        </div>
      </div>
    </Card>
  );
}
