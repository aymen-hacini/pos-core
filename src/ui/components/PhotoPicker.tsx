import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { fileToThumb } from "../photo";
import { usePos } from "../store";
import { Icon } from "./icons";
import { cx } from "./kit";

/** Square photo slot: tap to pick an image file; it is cropped and shrunk before saving. */
export function PhotoPicker({ value, onChange, size = "md" }: { value: string | null; onChange: (v: string | null) => void; size?: "sm" | "md" }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const dim = size === "sm" ? "size-24" : "size-32";
  return (
    <div data-tour="photo-picker" className="flex shrink-0 flex-col items-center gap-1">
      <button
        type="button"
        onClick={() => input.current?.click()}
        className={cx(dim, "group relative grid place-items-center overflow-hidden rounded-2xl bg-surface ring-1 ring-line transition-all hover:ring-brand-500", busy && "animate-pulse")}
      >
        {value ? (
          <img src={value} alt="" className="size-full object-cover" />
        ) : (
          <span className="flex flex-col items-center gap-1 text-xs text-muted"><Icon name="photo" className="size-7" />{t("catalog.addPhoto")}</span>
        )}
        {value && <span className="absolute inset-x-0 bottom-0 bg-ink/60 py-0.5 text-center text-[11px] text-white opacity-0 transition-opacity group-hover:opacity-100">{t("catalog.changePhoto")}</span>}
      </button>
      {value && <button type="button" className="text-xs text-rose-700 hover:underline" onClick={() => onChange(null)}>{t("catalog.removePhoto")}</button>}
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          setBusy(true);
          try { onChange(await fileToThumb(f)); } catch { usePos.getState().toast("error", t("errors.invalid_photo")); } finally { setBusy(false); }
        }}
      />
    </div>
  );
}
