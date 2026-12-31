import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { itemName, listItems, type Item } from "../../core/catalog";
import { getCustomer } from "../../core/customers";
import { listStaff, type Staff } from "../../core/staff";
import { APPOINTMENTS_KEY, arriveAppointment, listAppointments, localStamp, setAppointmentStatus, type Appointment } from "../../modules/appointments";
import {
  addToQueue, backToWaiting, estimateWaits, finishTicket, listQueue, serviceDurations, startServing, ticketMinutes, type QueueTicket,
} from "../../modules/queue";
import { cartFor } from "../carts";
import { attempt, Button, cx, Field, Input, Modal, Page, useLoad } from "../components/kit";
import { Icon } from "../components/icons";
import { useHotkeys } from "../shortcuts";
import { play } from "../sound";
import { actor, ctx, usePos } from "../store";

/** Re-renders every 30 s so waiting times and timers stay fresh. */
function useTick(ms = 30_000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** "12 min" / "1 h 05" in the UI language. */
export function useFmtMin() {
  const { t } = useTranslation();
  return (m: number) => (m < 60 ? t("queue.mins", { n: m }) : t("queue.hours", { h: Math.floor(m / 60), m: String(m % 60).padStart(2, "0") }));
}

function Avatar({ s, size = "size-9" }: { s: Pick<Staff, "name" | "color">; size?: string }) {
  return <span className={cx(size, "grid shrink-0 place-items-center rounded-full text-sm font-bold text-white")} style={{ background: s.color }}>{s.name.slice(0, 1)}</span>;
}

/** Walk-ins take a number; each barber calls the next; charging opens the checkout with everything filled in. */
export function Queue() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const fmtMin = useFmtMin();
  const apptsOn = usePos((s) => s.modules.has(APPOINTMENTS_KEY));
  const [tickets, reload] = useLoad(() => listQueue(ctx()), []);
  const [staff] = useLoad(() => listStaff(ctx()), []);
  const [items] = useLoad(() => listItems(ctx()), []);
  const [durations] = useLoad(() => serviceDurations(ctx().db), []);
  const today = localStamp(new Date()).slice(0, 10);
  const [appts, reloadAppts] = useLoad(() => (apptsOn ? listAppointments(ctx(), today) : Promise.resolve([] as Appointment[])), [apptsOn, today]);
  const [adding, setAdding] = useState(false);
  const [picking, setPicking] = useState<QueueTicket | null>(null);
  const [showDone, setShowDone] = useState(false);
  const now = useTick();

  const workers = staff ?? [];
  const byId = useMemo(() => new Map((items ?? []).map((i) => [i.id, i])), [items]);
  const all = tickets ?? [];
  const serving = all.filter((x) => x.status === "serving");
  const waiting = all.filter((x) => x.status === "waiting");
  const closed = all.filter((x) => x.status === "done" || x.status === "left");
  const waits = estimateWaits(all, workers.map((s) => s.id), durations ?? new Map(), new Date(now));
  const refresh = () => { reload(); reloadAppts(); };

  const serve = async (ticket: QueueTicket, staffId: string) => {
    if (await attempt(() => startServing(ctx(), actor(), ticket.id, staffId))) { play("add"); refresh(); }
  };
  /** Next customer for this barber: the first who asked for them, else the first who asked for anyone. */
  const callNext = (s: Staff) => {
    const next = waiting.find((x) => x.staff_id === s.id) ?? waiting.find((x) => !x.staff_id);
    if (next) void serve(next, s.id);
  };
  const charge = async (ticket: QueueTicket) => {
    const lines = ticket.item_ids.map((id) => byId.get(id)).filter((i): i is Item => !!i);
    const c = ticket.customer_id ? await getCustomer(ctx(), ticket.customer_id) : undefined;
    if (!(await attempt(() => finishTicket(ctx(), actor(), ticket.id, "done")))) return;
    usePos.setState({ pendingCart: cartFor(lines, ticket.staff_id, c ? { id: c.id, name: c.name, balance: c.balance, credit_limit: c.credit_limit } : null) });
    usePos.getState().go("checkout");
  };

  useHotkeys([{ keys: "F2|Alt+N|Insert", run: () => setAdding(true) }]);

  const upcoming = (appts ?? []).filter((a) => a.status === "booked");

  return (
    <Page
      title={t("queue.title")}
      actions={<Button data-tour="queue-add" variant="primary" onClick={() => setAdding(true)} kbd="F2"><Icon name="plus" className="size-4" /> {t("queue.add")}</Button>}
    >
      <div className="flex gap-5">
        <div className="min-w-0 flex-1 space-y-6">
          {/* Staff: who is serving whom, who is free */}
          <section data-tour="queue-staff">
            <h2 className="mb-2 text-sm font-bold text-muted">{t("queue.serving")}</h2>
            <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
              {workers.map((s, i) => {
                const cur = serving.find((x) => x.staff_id === s.id);
                const mins = cur?.started_at ? Math.max(0, Math.floor((now - Date.parse(cur.started_at)) / 60_000)) : 0;
                const planned = cur ? ticketMinutes(cur.item_ids, durations ?? new Map()) : 0;
                const late = cur && mins > planned;
                return (
                  <div key={s.id} className={cx("rounded-[var(--radius-box)] p-3.5 ring-1 transition-colors", cur ? "bg-white ring-line" : "bg-emerald-50/60 ring-emerald-200")}>
                    <div className="flex items-center gap-2.5">
                      <Avatar s={s} />
                      <span className="min-w-0 flex-1 truncate font-bold">{s.name}</span>
                      {cur ? (
                        <span className={cx("num rounded-full px-2 py-0.5 text-xs font-semibold", late ? "bg-amber-100 text-amber-800" : "bg-surface text-muted")}>{fmtMin(mins)} / {fmtMin(planned)}</span>
                      ) : (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">{t("queue.free")}</span>
                      )}
                    </div>
                    {cur ? (
                      <div className="mt-3 flex items-end justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-baseline gap-2">
                            <span className="num text-2xl font-bold">#{cur.number}</span>
                            <span className="truncate font-semibold">{cur.customer_name || t("queue.walkIn")}</span>
                          </div>
                          <div className="truncate text-xs text-muted">{cur.item_ids.map((id) => byId.get(id)).filter(Boolean).map((i) => itemName(i!, lang)).join(" · ") || "—"}</div>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <Button size="sm" variant="ghost" title={t("queue.backToWaiting")} onClick={async () => { if (await attempt(() => backToWaiting(ctx(), actor(), cur.id))) refresh(); }}><Icon name="undo" className="size-4" /></Button>
                          <Button hotkey={i < 9 ? `Alt+${i + 1}` : undefined} size="sm" variant="success" onClick={() => void charge(cur)}>{t("queue.charge")}</Button>
                        </div>
                      </div>
                    ) : (
                      <Button hotkey={i < 9 ? `Alt+${i + 1}` : undefined} size="sm" className="mt-3 w-full" disabled={!waiting.some((x) => !x.staff_id || x.staff_id === s.id)} onClick={() => callNext(s)}>
                        {t("queue.callNext")}
                      </Button>
                    )}
                  </div>
                );
              })}
              {!workers.length && <p className="text-muted">{t("queue.noStaff")}</p>}
            </div>
          </section>

          {/* Waiting line */}
          <section data-tour="queue-waiting">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-bold text-muted">
              {t("queue.waiting")} <span className="num rounded-full bg-ink px-2 text-xs text-white">{waiting.length}</span>
            </h2>
            {!waiting.length && (
              <div className="flex flex-col items-center gap-2 rounded-[var(--radius-box)] border-2 border-dashed border-line p-8 text-center text-muted">
                <Icon name="queue" className="size-8 opacity-50" />
                {t("queue.empty")}
              </div>
            )}
            <ol className="space-y-2">
              {waiting.map((x, i) => {
                const pref = workers.find((s) => s.id === x.staff_id);
                const eta = waits.get(x.id);
                return (
                  <li key={x.id} className="flex animate-rise items-center gap-3 rounded-[var(--radius-box)] bg-white p-3 ring-1 ring-line">
                    <span className={cx("num grid size-12 shrink-0 place-items-center rounded-xl text-xl font-bold", i === 0 ? "bg-ink text-white" : "bg-surface")}>{x.number}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-bold">{x.customer_name || t("queue.walkIn")}</span>
                        {x.appointment_id && <span className="rounded-full bg-sky-100 px-2 text-xs font-semibold text-sky-800">{t("queue.booked")}</span>}
                        {pref && <span className="flex items-center gap-1 rounded-full bg-surface py-0.5 ps-0.5 pe-2 text-xs font-semibold"><Avatar s={pref} size="size-5" />{pref.name}</span>}
                      </div>
                      <div className="truncate text-xs text-muted">{x.item_ids.map((id) => byId.get(id)).filter(Boolean).map((it) => itemName(it!, lang)).join(" · ") || t("queue.noServices")}</div>
                    </div>
                    <div className="shrink-0 text-end">
                      <div className="num text-lg font-bold text-brand-700">{eta === undefined ? "—" : eta === 0 ? t("queue.now") : `~${fmtMin(eta)}`}</div>
                      <div className="text-[11px] text-muted">{t("queue.since", { time: fmtMin(Math.max(0, Math.floor((now - Date.parse(x.created_at)) / 60_000))) })}</div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <Button size="sm" variant="primary" onClick={() => (x.staff_id && !serving.some((sv) => sv.staff_id === x.staff_id) ? void serve(x, x.staff_id) : setPicking(x))}>{t("queue.serve")}</Button>
                      <Button size="sm" variant="ghost" className="text-rose-700" title={t("queue.left")} onClick={async () => { if (await attempt(() => finishTicket(ctx(), actor(), x.id, "left"))) { play("remove"); refresh(); } }}>×</Button>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>

          {closed.length > 0 && (
            <section>
              <button className="text-sm font-semibold text-muted hover:text-ink" onClick={() => setShowDone(!showDone)}>
                {showDone ? "▾" : "▸"} {t("queue.closedToday", { count: closed.length })}
              </button>
              {showDone && (
                <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2 xl:grid-cols-3">
                  {closed.map((x) => (
                    <li key={x.id} className={cx("flex justify-between rounded-lg bg-white px-3 py-1.5 ring-1 ring-line", x.status === "left" && "text-muted line-through")}>
                      <span><span className="num font-bold">#{x.number}</span> {x.customer_name || t("queue.walkIn")}</span>
                      <span className="text-muted">{workers.find((s) => s.id === x.staff_id)?.name ?? ""}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>

        {apptsOn && (
          <aside data-tour="queue-appointments" className="w-72 shrink-0">
            <h2 className="mb-2 flex items-center justify-between text-sm font-bold text-muted">
              {t("queue.todayAppointments")}
              <button className="text-brand-700 hover:underline" onClick={() => usePos.getState().go("appointments")}>{t("queue.allAppointments")}</button>
            </h2>
            {!upcoming.length && <p className="rounded-[var(--radius-box)] bg-white p-4 text-center text-sm text-muted ring-1 ring-line">{t("appointments.noneToday")}</p>}
            <ul className="space-y-2">
              {upcoming.map((a) => {
                const s = workers.find((w) => w.id === a.staff_id);
                const late = localStamp(new Date(now)) > a.start_at;
                return (
                  <li key={a.id} className="rounded-[var(--radius-box)] bg-white p-3 ring-1 ring-line">
                    <div className="flex items-center gap-2">
                      <span className={cx("num rounded-lg px-2 py-0.5 text-sm font-bold", late ? "bg-amber-100 text-amber-800" : "bg-sky-50 text-sky-800")}>{a.start_at.slice(11)}</span>
                      <span className="min-w-0 flex-1 truncate font-semibold">{a.customer_name}</span>
                      {s && <Avatar s={s} size="size-6" />}
                    </div>
                    <div className="mt-2 flex gap-1">
                      <Button size="sm" variant="primary" className="flex-1" onClick={async () => { if (await attempt(() => arriveAppointment(ctx(), actor(), a.id, { toQueue: true }))) { play("add"); refresh(); } }}>{t("appointments.arrived")}</Button>
                      {late && <Button size="sm" variant="ghost" className="text-rose-700" onClick={async () => { if (await attempt(() => setAppointmentStatus(ctx(), actor(), a.id, "no_show"))) refresh(); }}>{t("appointments.noShow")}</Button>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </aside>
        )}
      </div>

      {adding && (
        <AddTicket
          staff={workers}
          items={(items ?? []).filter((i) => i.kind === "service")}
          estimate={(staffId, itemIds) => {
            const fake = { id: "new", status: "waiting" as const, staff_id: staffId, item_ids: itemIds, started_at: null };
            return estimateWaits([...all, fake], workers.map((s) => s.id), durations ?? new Map(), new Date()).get("new");
          }}
          onClose={() => setAdding(false)}
          onAdded={(n) => { setAdding(false); refresh(); usePos.getState().toast("ok", t("queue.ticketTaken", { n })); }}
        />
      )}
      {picking && (
        <Modal title={t("queue.whoServes", { n: picking.number })} onClose={() => setPicking(null)}>
          <div className="grid grid-cols-2 gap-2">
            {workers.map((s) => {
              const busy = serving.some((x) => x.staff_id === s.id);
              return (
                <button key={s.id} disabled={busy} onClick={() => { void serve(picking, s.id); setPicking(null); }} className="flex items-center gap-2 rounded-xl p-3 text-start ring-1 ring-line transition-all hover:ring-brand-500 disabled:opacity-40">
                  <Avatar s={s} />
                  <span className="font-semibold">{s.name}</span>
                  <span className="ms-auto text-xs text-muted">{busy ? t("queue.busy") : t("queue.free")}</span>
                </button>
              );
            })}
          </div>
        </Modal>
      )}
    </Page>
  );
}

function AddTicket({ staff, items, estimate, onClose, onAdded }: {
  staff: Staff[];
  items: Item[];
  estimate: (staffId: string | null, itemIds: string[]) => number | undefined;
  onClose: () => void;
  onAdded: (n: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [staffId, setStaffId] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const fmtMin = useFmtMin();
  const eta = estimate(staffId, picked);
  const save = async () => {
    let n = 0;
    if (await attempt(async () => { n = (await addToQueue(ctx(), actor(), { customerName: name, phone, staffId, itemIds: picked })).number; })) { play("success"); onAdded(n); }
  };
  return (
    <Modal
      title={t("queue.add")}
      onClose={onClose}
      footer={<>
        {eta !== undefined && <span className="me-auto text-sm text-muted">{t("queue.estimate")} <b className="num text-ink">{eta === 0 ? t("queue.now") : `~${fmtMin(eta)}`}</b></span>}
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" onClick={save} kbd="Enter">{t("queue.takeNumber")}</Button>
      </>}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label={`${t("common.name")} (${t("common.optional")})`}><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } }} /></Field>
          <Field label={`${t("common.phone")} (${t("common.optional")})`}><Input dir="ltr" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } }} /></Field>
        </div>
        {staff.length > 0 && (
          <Field label={t("queue.preferred")}>
            <div className="flex flex-wrap gap-2">
              <Chip active={!staffId} onClick={() => setStaffId(null)}>{t("queue.anyone")}</Chip>
              {staff.map((s) => <Chip key={s.id} active={staffId === s.id} onClick={() => setStaffId(s.id)}><Avatar s={s} size="size-5" />{s.name}</Chip>)}
            </div>
          </Field>
        )}
        {items.length > 0 && (
          <Field label={`${t("queue.services")} (${t("common.optional")})`}>
            <div className="flex flex-wrap gap-2">
              {items.map((i) => (
                <Chip key={i.id} active={picked.includes(i.id)} onClick={() => setPicked(picked.includes(i.id) ? picked.filter((x) => x !== i.id) : [...picked, i.id])}>
                  {itemName(i, i18n.language as "ar" | "fr")}
                </Chip>
              ))}
            </div>
          </Field>
        )}
      </div>
    </Modal>
  );
}

export function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={() => { play("tap"); onClick(); }}
      className={cx("flex items-center gap-1.5 rounded-full py-1.5 ps-2 pe-3 text-sm font-semibold transition-colors", active ? "bg-ink text-white" : "bg-white ring-1 ring-line hover:ring-slate-300")}
    >
      {children}
    </button>
  );
}
