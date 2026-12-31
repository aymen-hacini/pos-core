import { useTranslation } from "react-i18next";
import { Icon } from "../components/icons";
import { Page } from "../components/kit";
import { SHORTCUT_SHEET } from "../shortcuts";
import { LESSONS, lessonAvailable } from "../tour/lessons";
import { usePos } from "../store";
import { useTour } from "../tour/Tour";
import { play } from "../sound";

export function Guide() {
  const { t } = useTranslation();
  const modules = usePos((s) => s.modules);
  return (
    <Page title={t("tour.title")}>
      <p className="mb-5 max-w-2xl text-muted">{t("tour.intro")}</p>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {LESSONS.filter((l) => lessonAvailable(l, modules)).map((l) => (
          <button
            key={l.id}
            data-tour={`lesson-${l.id}`}
            onClick={() => { play("tap"); useTour.getState().start(l.id); }}
            className="group flex items-start gap-3 rounded-[var(--radius-box)] bg-white p-4 text-start ring-1 ring-line transition-all hover:-translate-y-0.5 hover:ring-brand-500"
          >
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 transition-colors group-hover:bg-brand-600 group-hover:text-white">
              <Icon name={l.icon} />
            </span>
            <span className="min-w-0">
              <span className="block font-bold">{t(`tour.lessons.${l.id}.title`)}</span>
              <span className="block text-sm text-muted">{t(`tour.lessons.${l.id}.summary`)}</span>
              <span className="mt-1 block text-xs text-brand-700">▶ {t("tour.watch", { n: l.steps.length })}</span>
            </span>
          </button>
        ))}
      </div>
      <h2 className="mt-8 mb-3 text-lg font-bold">{t("shortcuts.title")}</h2>
      <ShortcutSheet />
    </Page>
  );
}

export function ShortcutSheet() {
  const { t } = useTranslation();
  return (
    <div className="gap-4 md:columns-2 lg:columns-3" data-tour="shortcut-sheet">
      {SHORTCUT_SHEET.map((g) => (
        <section key={g.group} className="mb-4 break-inside-avoid rounded-[var(--radius-box)] bg-white p-4 ring-1 ring-line">
          <h3 className="mb-2 font-bold">{t(`shortcuts.groups.${g.group}`)}</h3>
          <dl className="space-y-1.5">
            {g.items.map((i) => (
              <div key={i.label} className="flex items-center justify-between gap-3 text-sm">
                <dt className="text-ink/80">{t(`shortcuts.items.${i.label}`)}</dt>
                <dd className="flex shrink-0 gap-1" dir="ltr">
                  {i.keys.split(" ").filter(Boolean).map((k) => <kbd key={k} className="bg-surface !opacity-100 text-ink">{k}</kbd>)}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
