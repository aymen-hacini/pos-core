import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { BusinessType } from "../../core/presets";
import { setupShop } from "../../core/shop";
import { loadStarterCatalog } from "../../core/starter";
import { starterData } from "../starter";
import { applyLanguage } from "../../i18n";
import { attempt, Button, cx, Field, Input, Toggle } from "../components/kit";
import { ctx, usePos } from "../store";
import { EDITION } from "../../edition";
import { JoinFromCloud } from "../cloud";

const TYPES: BusinessType[] = [
  "barbershop", "grocery", "restaurant", "cafe", "icecream", "bakery", "butcher",
  "hardware", "autoparts", "repair", "phone", "clothing", "cosmetics", "other",
];

export function Setup() {
  const { t } = useTranslation();
  const [lang, setLang] = useState<"ar" | "fr">("ar");
  const [shopName, setShopName] = useState("");
  // An edition is made for one business: no need to ask.
  const [type, setType] = useState<BusinessType>(EDITION.business ?? "barbershop");
  const [ownerName, setOwnerName] = useState("");
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [seed, setSeed] = useState(true);
  const [starter, setStarter] = useState(true);
  const [busy, setBusy] = useState(false);
  const [joining, setJoining] = useState(false);

  const pinOk = /^\d{4,6}$/.test(pin);
  const valid = shopName.trim() && ownerName.trim() && pinOk && pin === pin2;

  return (
    <div className="flex h-full items-center justify-center overflow-y-auto bg-gradient-to-br from-brand-700 to-slate-900 p-6">
      <div className="w-full max-w-2xl rounded-2xl bg-white p-8 shadow-2xl">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            {EDITION.business && <div className="mb-1 inline-flex items-center gap-2 rounded-full px-3 py-0.5 text-sm font-bold text-white" style={{ background: EDITION.color }}>{lang === "ar" ? EDITION.name.ar : EDITION.name.fr}</div>}
            <h1 className="text-3xl font-bold">{t("setup.title")}</h1>
            <p className="text-muted">{t("setup.subtitle")}</p>
          </div>
          <div className="flex rounded-lg border p-1">
            {(["ar", "fr"] as const).map((l) => (
              <button key={l} onClick={() => { setLang(l); applyLanguage(l); }} className={cx("rounded-md px-3 py-1 font-semibold", lang === l ? "bg-brand-600 text-white" : "text-muted")}>
                {l === "ar" ? "العربية" : "Français"}
              </button>
            ))}
          </div>
        </div>
        {joining ? <JoinFromCloud onCancel={() => setJoining(false)} /> : <div className="space-y-4">
          <Field label={t("setup.shopName")}>
            <Input autoFocus value={shopName} onChange={(e) => setShopName(e.target.value)} />
          </Field>
          {!EDITION.business && <Field label={t("setup.businessType")}>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {TYPES.map((ty) => (
                <button key={ty} onClick={() => setType(ty)} className={cx("rounded-xl border-2 p-3 text-start font-semibold", type === ty ? "border-brand-600 bg-brand-50" : "border-line")}>
                  {t(`setup.types.${ty}`)}
                </button>
              ))}
            </div>
          </Field>}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t("setup.ownerName")}>
              <Input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} />
            </Field>
            <Field label={t("setup.ownerPin")}>
              <Input type="password" inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
            </Field>
            <Field label={t("setup.ownerPinConfirm")} hint={pin2 && pin !== pin2 ? t("setup.pinMismatch") : undefined}>
              <Input type="password" inputMode="numeric" maxLength={6} value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, ""))} />
            </Field>
          </div>
          <Toggle checked={seed} onChange={setSeed} label={t("setup.seedCatalog")} />
          {type === "grocery" && <Toggle checked={starter} onChange={setStarter} label={t("starter.setupToggle")} />}
          <Button
            variant="primary"
            size="lg"
            className="w-full"
            disabled={!valid || busy}
            onClick={async () => {
              setBusy(true);
              let ownerId = "";
              const ok = await attempt(async () => { ownerId = (await setupShop(ctx(), { shopName, businessType: type, language: lang, ownerName, ownerPin: pin, seedCatalog: seed })).ownerId; });
              // Algerian products with their barcodes, prices left to the shop. A failure here leaves a working shop.
              if (ok && type === "grocery" && starter) await attempt(async () => { await loadStarterCatalog(ctx(), { id: ownerId, role: "owner" }, await starterData()); });
              if (ok) await usePos.getState().refresh();
              setBusy(false);
            }}
          >
            {t("setup.start")}
          </Button>
          <button data-tour="setup-join-cloud" className="w-full text-center text-sm font-semibold text-brand-700 hover:underline" onClick={() => setJoining(true)}>
            {t("cloud.joinLink")}
          </button>
        </div>}
      </div>
    </div>
  );
}
