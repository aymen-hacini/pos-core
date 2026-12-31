import { useState } from "react";
import { useTranslation } from "react-i18next";
import { cx, Input, Modal } from "./components/kit";
import { isField, moveTo, type Command } from "./keynav";
import { usePos, type Screen } from "./store";

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Ctrl+K: type a few letters of any button, field or screen, then Enter. */
export function CommandBox({ commands, screens, onClose }: { commands: Command[]; screens: Screen[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const all = [
    ...commands.map((c) => ({
      ...c,
      // The box closes first, so the button is back on top when it is pressed.
      run: () => setTimeout(() => {
        if (!c.el.isConnected) return;
        moveTo(c.el);
        if (!isField(c.el)) c.el.click();
      }, 50),
    })),
    ...screens.map((s, i) => ({ label: t(`nav.${s}`), context: t("commands.screen"), keys: i < 10 && s !== "guide" ? `Ctrl+${(i + 1) % 10}` : "", run: () => usePos.getState().go(s) })),
  ];
  const words = plain(q).split(/\s+/).filter(Boolean);
  const starts = (label: string) => (words[0] && plain(label).startsWith(words[0]) ? 0 : 1);
  const found = all
    .filter((c) => words.every((w) => plain(`${c.label} ${c.context}`).includes(w)))
    .sort((a, b) => starts(a.label) - starts(b.label))
    .slice(0, 40);
  const run = (c: (typeof all)[number] | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };
  return (
    <Modal title={t("commands.title")} onClose={onClose}>
      <Input autoFocus placeholder={t("commands.placeholder")} className="h-12 text-lg" value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); run(found[0]); } }} />
      <ul className="mt-3 h-80 space-y-0.5 overflow-y-auto p-1">
        {found.map((c, i) => (
          <li key={i}>
            <button onClick={() => run(c)} className={cx("flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start hover:bg-surface", i === 0 && q && "bg-brand-50")}>
              <span className="truncate font-semibold">{c.label}</span>
              {c.context && <span className="truncate text-sm text-muted">{c.context}</span>}
              {c.keys && <kbd className="ms-auto shrink-0">{c.keys}</kbd>}
            </button>
          </li>
        ))}
        {!found.length && <li className="p-6 text-center text-muted">{t("commands.none")}</li>}
      </ul>
    </Modal>
  );
}
