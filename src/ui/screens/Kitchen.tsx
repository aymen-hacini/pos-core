import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { listCategories } from "../../core/catalog";
import {
  activeKitchenOrders, doneKitchenOrders, kitchenCategories, nextStatus, setKitchenCategories, setKitchenStatus,
  type KitchenOrder, type KitchenStatus,
} from "../../modules/kitchen";
import { attempt, Button, cx, Modal, Page, Toggle, useLoad } from "../components/kit";
import { Icon } from "../components/icons";
import { printKitchenTicket } from "../print";
import { useHotkeys } from "../shortcuts";
import { play } from "../sound";
import { actor, ctx, useCan } from "../store";

const COLUMNS: KitchenStatus[] = ["new", "preparing", "ready"];
const HEAD: Record<string, string> = { new: "bg-sky-100 text-sky-900", preparing: "bg-amber-100 text-amber-900", ready: "bg-emerald-100 text-emerald-900" };
/** Several tills and a kitchen screen share one database: look for new orders every few seconds. */
const POLL_MS = 4000;

function useMinutes() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(id); }, []);
  return (iso: string) => Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
}

/** Kitchen screen: orders by stage, oldest first, with how long they have waited. */
export function Kitchen() {
  const { t } = useTranslation();
  const canSetup = useCan("catalog.manage");
  const [orders, reload] = useLoad(() => activeKitchenOrders(ctx()), []);
  const [showDone, setShowDone] = useState(false);
  const [done, reloadDone] = useLoad(() => (showDone ? doneKitchenOrders(ctx()) : Promise.resolve([])), [showDone]);
  const [setup, setSetup] = useState(false);
  const minutes = useMinutes();
  const seen = useRef<number | null>(null);

  useEffect(() => { const id = setInterval(reload, POLL_MS); return () => clearInterval(id); }, [reload]);
  // A chime when a new order arrives (not on the first load).
  useEffect(() => {
    const n = orders?.filter((o) => o.status === "new").length ?? 0;
    if (seen.current !== null && n > seen.current) play("success");
    if (orders) seen.current = n;
  }, [orders]);

  const move = async (o: KitchenOrder, status: KitchenStatus) => {
    if (await attempt(() => setKitchenStatus(ctx(), actor(), o.id, status))) {
      play(status === "ready" ? "success" : "tap");
      reload();
      reloadDone();
    }
  };
  // Orders on the board, in reading order: keys 1 to 9 move the matching one to its next step.
  const board = COLUMNS.flatMap((s) => (orders ?? []).filter((o) => o.status === s)).slice(0, 9);
  const keyOf = (o: KitchenOrder) => { const i = board.indexOf(o); return i < 0 ? undefined : String(i + 1); };
  useHotkeys(board.map((o, i) => ({ keys: String(i + 1), run: () => void move(o, nextStatus(o.status)) })));

  return (
    <Page
      title={t("kitchen.title")}
      actions={<>
        <Button hotkey="Alt+H" size="sm" variant={showDone ? "primary" : "secondary"} onClick={() => setShowDone(!showDone)}>{t("kitchen.done")}</Button>
        {canSetup && <Button hotkey="Alt+O" data-tour="kitchen-setup" size="sm" onClick={() => setSetup(true)}><Icon name="settings" className="size-4" /> {t("kitchen.setup")}</Button>}
      </>}
    >
      <div data-tour="kitchen-board" className="grid h-full min-h-0 grid-cols-3 gap-3">
        {COLUMNS.map((s) => {
          const list = (orders ?? []).filter((o) => o.status === s);
          return (
            <section key={s} className="flex min-h-0 flex-col rounded-2xl bg-surface/60 p-2">
              <div className={cx("mb-2 flex items-center justify-between rounded-xl px-3 py-2 font-bold", HEAD[s])}>
                <span>{t(`kitchen.status.${s}`)}</span><span className="num">{list.length}</span>
              </div>
              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
                {list.map((o) => <OrderCard key={o.id} kbd={keyOf(o)} o={o} minutes={minutes(o.created_at)} onMove={move} />)}
                {list.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted">{t("kitchen.empty")}</p>}
              </div>
            </section>
          );
        })}
      </div>
      {showDone && (
        <Modal wide title={t("kitchen.done")} onClose={() => setShowDone(false)}>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
            {(done ?? []).map((o) => <OrderCard key={o.id} o={o} minutes={minutes(o.created_at)} onMove={move} />)}
            {done?.length === 0 && <p className="text-sm text-muted">{t("kitchen.empty")}</p>}
          </div>
        </Modal>
      )}
      {setup && <KitchenSetup onClose={() => setSetup(false)} />}
    </Page>
  );
}

function OrderCard({ o, kbd, minutes: m, onMove: move }: { o: KitchenOrder; kbd?: string; minutes: number; onMove: (o: KitchenOrder, s: KitchenStatus) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const name = (x: { name_fr: string; name_ar: string }) => (lang === "ar" ? x.name_ar || x.name_fr : x.name_fr || x.name_ar);
  const opts = (x: { options_fr: string; options_ar: string }) => (lang === "ar" ? x.options_ar || x.options_fr : x.options_fr || x.options_ar);

    const late = o.status !== "ready" && m >= 20 ? "late" : o.status !== "ready" && m >= 10 ? "slow" : "";
    return (
      <div className={cx("animate-rise rounded-2xl bg-white p-3 shadow-sm ring-1", late === "late" ? "ring-2 ring-rose-400" : late === "slow" ? "ring-amber-300" : "ring-line")}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="num text-3xl leading-none font-black">#{o.number}</div>
            {o.label && <div className="mt-1 font-semibold">{o.label}</div>}
          </div>
          <div className={cx("num rounded-full px-2 py-0.5 text-sm font-bold", late === "late" ? "bg-rose-100 text-rose-800" : late === "slow" ? "bg-amber-100 text-amber-900" : "bg-surface text-muted")}>
            {t("kitchen.minutes", { n: m })}
          </div>
        </div>
        <ul className="mt-2 space-y-1 border-t border-line pt-2">
          {o.lines.map((l) => (
            <li key={l.id}>
              <div className="flex items-baseline gap-1.5"><span className="num text-lg font-black">{l.qty}×</span><span className="text-lg font-semibold">{name(l)}</span></div>
              {opts(l) && <div className="ps-7 text-sm leading-snug text-brand-800">{opts(l)}</div>}
            </li>
          ))}
        </ul>
        {o.note && <div className="mt-2 rounded-lg bg-amber-50 px-2 py-1 text-sm font-semibold text-amber-900">{o.note}</div>}
        <div className="mt-3 flex gap-1.5">
          {o.status !== "served" && o.status !== "cancelled" && (
            <Button kbd={kbd} className="flex-1" variant={o.status === "preparing" ? "success" : "primary"} onClick={() => move(o, nextStatus(o.status))}>
              {t(`kitchen.action.${o.status}`)}
            </Button>
          )}
          {(o.status === "served" || o.status === "cancelled") && <Button className="flex-1" onClick={() => move(o, "ready")}>{t("kitchen.recall")}</Button>}
          <Button variant="ghost" title={t("kitchen.reprint")} onClick={() => void printKitchenTicket(o.id)}><Icon name="print" className="size-4" /></Button>
          {o.status === "new" && <Button variant="ghost" className="text-rose-600" title={t("kitchen.cancel")} onClick={() => move(o, "cancelled")}>×</Button>}
        </div>
      </div>
    );
  }

/** Which categories are cooked: their items go to the kitchen, the others (drinks…) don't. */
function KitchenSetup({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [cats] = useLoad(() => listCategories(ctx()), []);
  const [on, setOn] = useState<Set<string> | null>(null);
  const [loaded] = useLoad(() => kitchenCategories(ctx().db), []);
  const picked = on ?? loaded ?? new Set<string>();
  const save = async () => {
    if (await attempt(() => setKitchenCategories(ctx(), actor(), [...picked]), t("common.saved"))) onClose();
  };
  return (
    <Modal title={t("kitchen.setup")} onClose={onClose}
      footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" onClick={save}>{t("common.save")}</Button></>}>
      <p className="mb-3 text-sm text-muted">{t("kitchen.setupHint")}</p>
      <div className="space-y-1">
        {(cats ?? []).map((c) => (
          <Toggle key={c.id} checked={picked.has(c.id)} label={i18n.language === "ar" ? c.name_ar : c.name_fr}
            onChange={(b) => { const n = new Set(picked); if (b) n.add(c.id); else n.delete(c.id); setOn(n); }} />
        ))}
      </div>
    </Modal>
  );
}
