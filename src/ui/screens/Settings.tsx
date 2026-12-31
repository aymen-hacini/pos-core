import { useState } from "react";
import { useTranslation } from "react-i18next";
import { resetBrowserDb } from "../../adapters/browser-db";
import { backupNow, isTauri } from "../../adapters/tauri-db";
import { setModuleEnabled } from "../../core/modules";
import { setSetting, updateShop, type Shop } from "../../core/shop";
import { isoNow } from "../../core/util";
import { registry } from "../../modules";
import { listSystemPrinters, type PrinterConfig, type PrinterTarget } from "../../printing/printer";
import { attempt, Button, Card, cx, Field, Input, Page, Select, Toggle, useLoad } from "../components/kit";
import { Icon } from "../components/icons";
import { printTest } from "../print";
import { actor, ctx, usePos } from "../store";
import { NetworkSettings, UpdateSettings } from "./Network";
import { CloudSettings } from "../cloud";
import { shipsModule } from "../../edition";
import { DEFAULT_SCALE, getScaleConfig, setScaleConfig, type ScaleConfig } from "../../core/weight";

export function Settings() {
  const { t } = useTranslation();
  return (
    <Page title={t("settings.title")}>
      <div className="grid gap-5 xl:grid-cols-2">
        <ShopSettings />
        <PrinterSettings />
        <ModuleSettings />
        <BackupSettings />
        <ScaleSettings />
        <NetworkSettings />
        <CloudSettings />
        <UpdateSettings />
      </div>
    </Page>
  );
}

function ShopSettings() {
  const { t } = useTranslation();
  const shop = usePos((s) => s.shop)!;
  const [v, setV] = useState<Shop>(shop);
  const set = <K extends keyof Shop>(k: K, val: Shop[K]) => setV({ ...v, [k]: val });
  return (
    <Card tour="settings-shop" title={t("settings.shop")} actions={<Button variant="primary" size="sm" onClick={async () => {
      const ok = await attempt(() => updateShop(ctx(), {
        name: v.name, address: v.address, phone: v.phone, nif: v.nif, rc: v.rc, language: v.language, numerals: v.numerals,
        rounding_step: v.rounding_step, receipt_footer: v.receipt_footer, receipt_bilingual: v.receipt_bilingual,
      }), t("common.saved"));
      if (ok) await usePos.getState().refresh();
    }}>{t("common.save")}</Button>}>
      <div className="space-y-3">
        <Field label={t("common.name")}><Input value={v.name} onChange={(e) => set("name", e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("settings.address")}><Input value={v.address} onChange={(e) => set("address", e.target.value)} /></Field>
          <Field label={t("common.phone")}><Input value={v.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
          <Field label={`${t("settings.nif")} (${t("common.optional")})`}><Input value={v.nif} onChange={(e) => set("nif", e.target.value)} /></Field>
          <Field label={`${t("settings.rc")} (${t("common.optional")})`}><Input value={v.rc} onChange={(e) => set("rc", e.target.value)} /></Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t("settings.language")}>
            <Select value={v.language} onChange={(e) => set("language", e.target.value as "ar" | "fr")}>
              <option value="ar">العربية</option>
              <option value="fr">Français</option>
            </Select>
          </Field>
          <Field label={t("settings.numerals")}>
            <Select value={v.numerals} onChange={(e) => set("numerals", e.target.value as "latin" | "arabic")}>
              <option value="latin">{t("settings.latin")}</option>
              <option value="arabic">{t("settings.arabic")}</option>
            </Select>
          </Field>
          <Field label={t("settings.rounding")}>
            <Select value={v.rounding_step} onChange={(e) => set("rounding_step", Number(e.target.value))}>
              <option value={1}>{t("settings.roundingNone")}</option>
              {[5, 10, 50, 100].map((n) => <option key={n} value={n}>{n} DA</option>)}
            </Select>
          </Field>
        </div>
        <Field label={t("settings.footer")}><Input value={v.receipt_footer} onChange={(e) => set("receipt_footer", e.target.value)} /></Field>
        <Toggle checked={v.receipt_bilingual === 1} onChange={(b) => set("receipt_bilingual", b ? 1 : 0)} label={t("settings.bilingual")} />
      </div>
    </Card>
  );
}

function PrinterSettings() {
  const { t } = useTranslation();
  const current = usePos((s) => s.printer);
  const [cfg, setCfg] = useState<PrinterConfig>(current);
  const [printers] = useLoad(() => listSystemPrinters(), []);
  const kind = cfg.target.kind;
  const kitchenOn = usePos((s) => s.modules.has("kitchen"));
  const setTarget = (target: PrinterTarget) => setCfg({ ...cfg, target });
  const save = async () => {
    if (await attempt(() => setSetting(ctx(), "printer", cfg), t("common.saved"))) await usePos.getState().refresh();
  };
  return (
    <Card
      tour="settings-printer"
      title={t("settings.printer")}
      actions={
        <>
          <Button hotkey="Ctrl+P" data-tour="test-print" size="sm" onClick={async () => { await save(); await printTest(); }}><Icon name="print" className="size-4" /> {t("settings.testPrint")}</Button>
          <Button variant="primary" size="sm" onClick={save}>{t("common.save")}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t("settings.printerType")}>
          <Select value={kind} onChange={(e) => {
            const k = e.target.value as PrinterTarget["kind"];
            setTarget(k === "none" ? { kind: "none" } : k === "windows" ? { kind: "windows", name: printers?.[0] ?? "" } : k === "network" ? { kind: "network", host: "192.168.1.100", port: 9100 } : { kind: "device", path: "COM3" });
          }}>
            <option value="none">{t("settings.printerNone")}</option>
            <option value="windows">{t("settings.printerWindows")}</option>
            <option value="network">{t("settings.printerNetwork")}</option>
            <option value="device">{t("settings.printerDevice")}</option>
          </Select>
        </Field>
        {cfg.target.kind === "windows" && (
          <Field label={t("settings.printerName")}>
            {printers && printers.length > 0 ? (
              <Select value={cfg.target.name} onChange={(e) => setTarget({ kind: "windows", name: e.target.value })}>
                {printers.map((p) => <option key={p} value={p}>{p}</option>)}
              </Select>
            ) : (
              <Input value={cfg.target.name} onChange={(e) => setTarget({ kind: "windows", name: e.target.value })} />
            )}
          </Field>
        )}
        {cfg.target.kind === "network" && (
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2"><Field label={t("settings.host")}><Input dir="ltr" value={cfg.target.host} onChange={(e) => setTarget({ kind: "network", host: e.target.value, port: (cfg.target as { port?: number }).port })} /></Field></div>
            <Field label={t("settings.port")}><Input dir="ltr" value={cfg.target.port ?? 9100} onChange={(e) => setTarget({ kind: "network", host: (cfg.target as { host: string }).host, port: Number(e.target.value) || 9100 })} /></Field>
          </div>
        )}
        {cfg.target.kind === "device" && (
          <Field label={t("settings.devicePath")}><Input dir="ltr" value={cfg.target.path} onChange={(e) => setTarget({ kind: "device", path: e.target.value })} /></Field>
        )}
        <Field label={t("settings.paper")}>
          <div className="flex gap-2">
            {([58, 80] as const).map((p) => (
              <button key={p} onClick={() => setCfg({ ...cfg, paper: p })} className={cx("rounded-lg border-2 px-4 py-2 font-bold", cfg.paper === p ? "border-brand-600 bg-brand-50" : "border-line")}>{p} mm</button>
            ))}
          </div>
        </Field>
        <Toggle checked={cfg.autoPrint} onChange={(b) => setCfg({ ...cfg, autoPrint: b })} label={t("settings.autoPrint")} />
        <Toggle checked={cfg.cut} onChange={(b) => setCfg({ ...cfg, cut: b })} label={t("settings.cut")} />
        <Toggle checked={cfg.drawer} onChange={(b) => setCfg({ ...cfg, drawer: b })} label={t("settings.drawer")} />
        {kitchenOn && (
          <div data-tour="kitchen-printer" className="space-y-2 rounded-xl bg-surface p-3">
            <Field label={t("settings.kitchenPrinter")} hint={t("settings.kitchenPrinterHint")}>
              <Select value={cfg.kitchen?.kind ?? "same"} onChange={(e) => {
                const k = e.target.value;
                setCfg({ ...cfg, kitchen: k === "same" ? null : k === "windows" ? { kind: "windows", name: printers?.[0] ?? "" } : { kind: "network", host: "192.168.1.101", port: 9100 } });
              }}>
                <option value="same">{t("settings.kitchenSame")}</option>
                <option value="windows">{t("settings.printerWindows")}</option>
                <option value="network">{t("settings.printerNetwork")}</option>
              </Select>
            </Field>
            {cfg.kitchen?.kind === "windows" && (
              <Field label={t("settings.printerName")}>
                {printers && printers.length > 0
                  ? <Select value={cfg.kitchen.name} onChange={(e) => setCfg({ ...cfg, kitchen: { kind: "windows", name: e.target.value } })}>{printers.map((p) => <option key={p} value={p}>{p}</option>)}</Select>
                  : <Input value={cfg.kitchen.name} onChange={(e) => setCfg({ ...cfg, kitchen: { kind: "windows", name: e.target.value } })} />}
              </Field>
            )}
            {cfg.kitchen?.kind === "network" && (
              <Field label={t("settings.host")}><Input dir="ltr" value={cfg.kitchen.host} onChange={(e) => setCfg({ ...cfg, kitchen: { kind: "network", host: e.target.value, port: 9100 } })} /></Field>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

function ModuleSettings() {
  const { t } = useTranslation();
  const modules = usePos((s) => s.modules);
  return (
    <Card title={t("settings.modules")}>
      {registry.all().filter((m) => shipsModule(m.key)).map((m) => (
        <Toggle
          key={m.key}
          checked={modules.has(m.key)}
          label={t(`settings.moduleNames.${m.key}`)}
          onChange={async (b) => {
            if (await attempt(() => setModuleEnabled(ctx().db, m.key, b, isoNow()))) await usePos.getState().refresh();
          }}
        />
      ))}
    </Card>
  );
}

function BackupSettings() {
  const { t } = useTranslation();
  const demo = usePos((s) => s.demo);
  const current = usePos((s) => s.backupDir);
  const [dir, setDir] = useState(current);
  return (
    <Card tour="settings-backup" title={t("settings.backup")}>
      <div className="space-y-3">
        <p className="text-sm text-muted">{t("settings.backupHint")}</p>
        <Field label={t("settings.backupDir")}><Input dir="ltr" placeholder="E:\\POS-backup" value={dir} onChange={(e) => setDir(e.target.value)} /></Field>
        <div className="flex gap-2">
          <Button onClick={async () => { if (await attempt(() => setSetting(ctx(), "backup_dir", dir.trim()), t("common.saved"))) await usePos.getState().refresh(); }}>{t("common.save")}</Button>
          <Button variant="primary" disabled={!isTauri()} onClick={async () => {
            let path = "";
            if (await attempt(async () => { path = await backupNow(dir.trim() || null); })) usePos.getState().toast("ok", t("settings.backupDone", { path }));
          }}>{t("settings.backupNow")}</Button>
          {demo && <Button variant="danger" onClick={async () => { localStorage.clear(); await resetBrowserDb(); location.reload(); }}>{t("settings.resetDemo")}</Button>}
        </div>
      </div>
    </Card>
  );
}

/** Label scale (fruit and vegetables, meat): how to read the barcodes it prints. Shown with the barcode module. */
function ScaleSettings() {
  const { t } = useTranslation();
  const on = usePos((s) => s.modules.has("barcode"));
  const [saved] = useLoad(() => getScaleConfig(ctx()), []);
  const [v, setV] = useState<ScaleConfig | null>(null);
  if (!on || !saved) return null;
  const c = v ?? saved;
  return (
    <Card tour="settings-scale" title={t("weight.scale")} actions={<Button size="sm" variant="primary" onClick={() => attempt(() => setScaleConfig(ctx(), actor(), c), t("common.saved"))}>{t("common.save")}</Button>}>
      <div className="space-y-3">
        <p className="text-sm text-muted">{t("weight.scaleHint")}</p>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t("weight.prefixes")}>
            <Input dir="ltr" className="num" value={c.prefixes.join(" ")} onChange={(e) => setV({ ...c, prefixes: e.target.value.split(/[\s,]+/).filter(Boolean) })} />
          </Field>
          <Field label={t("weight.pluDigits")}>
            <Select value={c.pluDigits} onChange={(e) => setV({ ...c, pluDigits: Number(e.target.value) as 4 | 5 })}><option value={4}>4</option><option value={5}>5</option></Select>
          </Field>
          <Field label={t("weight.value")}>
            <Select value={c.value} onChange={(e) => setV({ ...c, value: e.target.value as ScaleConfig["value"] })}>
              <option value="weight">{t("weight.values.weight")}</option>
              <option value="price">{t("weight.values.price")}</option>
            </Select>
          </Field>
        </div>
        {v && <Button size="sm" variant="ghost" onClick={() => setV(DEFAULT_SCALE)}>{t("common.reset")}</Button>}
      </div>
    </Card>
  );
}
