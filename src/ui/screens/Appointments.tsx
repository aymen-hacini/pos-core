import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { itemName, listItems, type Item } from "../../core/catalog";
import { listStaff, type Staff } from "../../core/staff";
import {
  addMinutes, arriveAppointment, bookAppointment, listAppointments, localStamp, minuteOfDay, setAppointmentStatus, updateAppointment,
  type Appointment, type AppointmentStatus,
} from "../../modules/appointments";
import { QUEUE_KEY, serviceDurations } from "../../modules/queue";
import { SERVICES_KEY } from "../../modules/services";
import { attempt, Button, cx, Field, Input, Modal, MoneyInput, Page, Select, useLoad } from "../components/kit";
import { Icon } from "../components/icons";
import { useHotkeys } from "../shortcuts";
import { play } from "../sound";
import { actor, ctx, usePos } from "../store";
import { Chip } from "./Queue";

const PX_PER_MIN = 1.5;
const OPEN = 8 * 60;
const CLOSE = 21 * 60;

function shiftDay(day: string, n: number): string {
  const d = new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)) + n);
  return localStamp(d).slice(0, 10);
}

const STATUS_STYLE: Record<AppointmentStatus, string> = {
  booked: "",
  arrived: "ring-2 ring-offset-1 ring-brand-600",
  done: "opacity-50",
  cancelled: "opacity-40 line-through",
  no_show: "opacity-40 line-through",
};

/** One day, one column per staff member; click an empty slot to book, a booking to open it. */
export function Appointments() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const servicesOn = usePos((s) => s.modules.has(SERVICES_KEY));
  const queueOn = usePos((s) => s.modules.has(QUEUE_KEY));
  const [day, setDay] = useState(() => localStamp(new Date()).slice(0, 10));
  const [appts, reload] = useLoad(() => listAppointments(ctx(), day), [day]);
  const [staff] = useLoad(() => listStaff(ctx()), []);
  const [items] = useLoad(() => listItems(ctx()), []);
  const [durations] = useLoad(() => serviceDurations(ctx().db), []);
  const [edit, setEdit] = useState<Partial<Appointment> | null>(null);
  const [open, setOpen] = useState<Appointment | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(id); }, []);
  const scroller = useRef<HTMLDivElement>(null);

  const list = appts ?? [];
  const isListed = (id: string | null) => !!id && !!staff?.some((s) => s.id === id);
  // Bookings with anyone, or with somebody who has left, get a column of their own so none is hidden.
  const columns: (Staff | null)[] = servicesOn && staff?.length ? [...staff, ...(list.some((a) => !isListed(a.staff_id)) ? [null] : [])] : [null];
  const start = Math.min(OPEN, ...list.map((a) => Math.floor(minuteOfDay(a.start_at) / 60) * 60));
  const end = Math.max(CLOSE, ...list.map((a) => Math.ceil((minuteOfDay(a.start_at) + a.duration_min) / 60) * 60));
  const hours = Array.from({ length: (end - start) / 60 }, (_, i) => start + i * 60);
  const today = localStamp(now).slice(0, 10);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const byId = useMemo(() => new Map((items ?? []).map((i) => [i.id, i])), [items]);
  const counts = { total: list.filter((a) => a.status !== "no_show").length, waiting: list.filter((a) => a.status === "booked").length };

  // Open on the current hour.
  useEffect(() => {
    if (day === today && scroller.current) scroller.current.scrollTop = Math.max(0, (nowMin - start - 60) * PX_PER_MIN);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, appts === undefined]);

  useHotkeys([
    { keys: "ArrowLeft", run: () => setDay((d) => shiftDay(d, document.documentElement.dir === "rtl" ? 1 : -1)) },
    { keys: "ArrowRight", run: () => setDay((d) => shiftDay(d, document.documentElement.dir === "rtl" ? -1 : 1)) },
    { keys: "t", run: () => setDay(today) },
    { keys: "n|F2", run: () => setEdit({ start_at: `${day}T${day === today ? String(Math.min(20, now.getHours() + 1)).padStart(2, "0") : "10"}:00`, duration_min: 30 }) },
  ]);

  const dateLabel = new Date(`${day}T12:00`).toLocaleDateString(lang === "ar" ? "ar-DZ" : "fr-DZ", { weekday: "long", day: "numeric", month: "long" });

  return (
    <Page
      title={t("appointments.title")}
      actions={
        <>
          <div data-tour="appt-day" className="flex items-center gap-1 rounded-full bg-white p-1 ring-1 ring-line">
            <button className="grid size-8 place-items-center rounded-full hover:bg-surface rtl:rotate-180" onClick={() => setDay(shiftDay(day, -1))} aria-label="‹">‹</button>
            <button className={cx("rounded-full px-3 py-1 text-sm font-semibold", day === today ? "bg-ink text-white" : "hover:bg-surface")} onClick={() => setDay(today)}>{t("common.today")}</button>
            <input type="date" className="num rounded-full px-2 py-1 text-sm" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
            <button className="grid size-8 place-items-center rounded-full hover:bg-surface rtl:rotate-180" onClick={() => setDay(shiftDay(day, 1))} aria-label="›">›</button>
          </div>
          <Button data-tour="appt-add" variant="primary" kbd="N" onClick={() => setEdit({ start_at: `${day}T10:00`, duration_min: 30 })}><Icon name="plus" className="size-4" /> {t("appointments.new")}</Button>
        </>
      }
    >
      <div className="mb-3 flex items-baseline gap-3">
        <h2 className="text-lg font-bold first-letter:uppercase">{dateLabel}</h2>
        <span className="text-sm text-muted">{t("appointments.count", { count: counts.total })}</span>
      </div>
      <div data-tour="appt-grid" ref={scroller} className="relative max-h-[calc(100vh-190px)] overflow-auto rounded-[var(--radius-box)] bg-white ring-1 ring-line">
        {/* Column headers */}
        <div className="sticky top-0 z-20 flex border-b border-line bg-white/95 backdrop-blur">
          <div className="w-14 shrink-0" />
          {columns.map((s, i) => (
            <div key={s?.id ?? i} className="flex min-w-[150px] flex-1 items-center gap-2 border-s border-line px-3 py-2 font-semibold">
              {s ? <><span className="size-3 rounded-full" style={{ background: s.color }} />{s.name}</> : <span className="text-muted">{t(columns.length === 1 ? "appointments.allBookings" : "queue.anyone")}</span>}
            </div>
          ))}
        </div>
        <div className="relative flex" style={{ height: (end - start) * PX_PER_MIN }}>
          {/* Hours */}
          <div className="relative w-14 shrink-0">
            {hours.map((h) => (
              <span key={h} className="num absolute end-2 -translate-y-2 text-xs text-muted" style={{ top: (h - start) * PX_PER_MIN }}>{String(h / 60).padStart(2, "0")}:00</span>
            ))}
          </div>
          {columns.map((s, ci) => (
            <div
              key={s?.id ?? ci}
              className="relative min-w-[150px] flex-1 cursor-copy border-s border-line"
              style={{ backgroundImage: `repeating-linear-gradient(to bottom, var(--color-line) 0 1px, transparent 1px ${30 * PX_PER_MIN}px)`, backgroundPositionY: 0 }}
              onClick={(e) => {
                const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
                const m = start + Math.floor(y / PX_PER_MIN / 15) * 15;
                play("tap");
                setEdit({ staff_id: s?.id ?? null, start_at: `${day}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`, duration_min: 30 });
              }}
            >
              {list.filter((a) => (s ? a.staff_id === s.id : columns.length === 1 || !isListed(a.staff_id))).map((a) => {
                const top = (minuteOfDay(a.start_at) - start) * PX_PER_MIN;
                const h = Math.max(22, a.duration_min * PX_PER_MIN - 2);
                const color = s?.color ?? staff?.find((x) => x.id === a.staff_id)?.color ?? "#0e8a7e";
                return (
                  <button
                    key={a.id}
                    onClick={(e) => { e.stopPropagation(); play("tap"); setOpen(a); }}
                    className={cx("absolute inset-x-1 z-10 flex flex-col overflow-hidden rounded-lg px-2 py-1 text-start text-xs shadow-sm transition-transform hover:scale-[1.01]", STATUS_STYLE[a.status])}
                    style={{ top, height: h, background: `color-mix(in srgb, ${color} 14%, white)`, borderInlineStart: `3px solid ${color}` }}
                  >
                    <span className="flex items-center gap-1.5 font-bold text-ink">
                      <span className="num">{a.start_at.slice(11)}</span>
                      <span className="truncate">{a.customer_name}</span>
                    </span>
                    {h > 34 && <span className="truncate text-muted">{a.item_ids.map((id) => byId.get(id)).filter(Boolean).map((i) => itemName(i!, lang)).join(" · ") || t("queue.mins", { n: a.duration_min })}</span>}
                    {a.status === "arrived" && h > 50 && <span className="mt-auto font-semibold text-brand-700">✓ {t("appointments.status.arrived")}</span>}
                  </button>
                );
              })}
            </div>
          ))}
          {day === today && nowMin >= start && nowMin <= end && (
            <div className="pointer-events-none absolute inset-x-0 z-10 flex items-center" style={{ top: (nowMin - start) * PX_PER_MIN }}>
              <span className="ms-12 size-2.5 rounded-full bg-rose-500" />
              <span className="h-0.5 flex-1 bg-rose-500/80" />
            </div>
          )}
        </div>
      </div>

      {edit && (
        <BookingDialog
          value={edit}
          staff={servicesOn ? staff ?? [] : []}
          services={(items ?? []).filter((i) => i.kind === "service")}
          durations={durations ?? new Map()}
          onClose={() => setEdit(null)}
          onSaved={(d) => { setEdit(null); setDay(d); reload(); }}
        />
      )}
      {open && (
        <BookingActions
          appt={open}
          queueOn={queueOn}
          staff={staff ?? []}
          items={byId}
          onClose={() => setOpen(null)}
          onEdit={() => { setEdit(open); setOpen(null); }}
          onDone={() => { setOpen(null); reload(); }}
        />
      )}
    </Page>
  );
}

function BookingDialog({ value, staff, services, durations, onClose, onSaved }: {
  value: Partial<Appointment>;
  staff: Staff[];
  services: Item[];
  durations: Map<string, number>;
  onClose: () => void;
  onSaved: (day: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [name, setName] = useState(value.customer_name ?? "");
  const [phone, setPhone] = useState(value.phone ?? "");
  const [staffId, setStaffId] = useState<string | null>(value.staff_id ?? null);
  const [date, setDate] = useState((value.start_at ?? "").slice(0, 10));
  const [time, setTime] = useState((value.start_at ?? "").slice(11));
  const [picked, setPicked] = useState<string[]>(value.item_ids ?? []);
  const [duration, setDuration] = useState<number | null>(value.duration_min ?? 30);
  const [note, setNote] = useState(value.note ?? "");
  const toggle = (id: string) => {
    const next = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id];
    setPicked(next);
    const sum = next.reduce((s, x) => s + (durations.get(x) || 0), 0);
    if (sum) setDuration(sum);
  };
  const save = async () => {
    const input = { customerName: name, phone, staffId, startAt: `${date}T${time}`, durationMin: duration ?? 30, itemIds: picked, note };
    const ok = await attempt(() => (value.id ? updateAppointment(ctx(), actor(), value.id, input) : bookAppointment(ctx(), actor(), input)).then(() => undefined), t("common.saved"));
    if (ok) { play("success"); onSaved(date); }
  };
  return (
    <Modal
      title={value.id ? t("common.edit") : t("appointments.new")}
      onClose={onClose}
      footer={<>
        {time && duration ? <span className="num me-auto text-sm text-muted">{time} → {addMinutes(`${date}T${time}`, duration).slice(11)}</span> : null}
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" disabled={!name.trim() || !date || !time} onClick={save}>{t("common.save")}</Button>
      </>}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("common.name")}><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label={`${t("common.phone")} (${t("common.optional")})`}><Input dir="ltr" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t("common.date")}><Input dir="ltr" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label={t("appointments.time")}><Input dir="ltr" type="time" step={900} value={time} onChange={(e) => setTime(e.target.value)} /></Field>
          <Field label={t("appointments.duration")}><MoneyInput value={duration} onChange={setDuration} /></Field>
        </div>
        {staff.length > 0 && (
          <Field label={t("appointments.with")}>
            <Select value={staffId ?? ""} onChange={(e) => setStaffId(e.target.value || null)}>
              <option value="">{t("queue.anyone")}</option>
              {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
        )}
        {services.length > 0 && (
          <Field label={`${t("queue.services")} (${t("common.optional")})`}>
            <div className="flex flex-wrap gap-2">
              {services.map((i) => <Chip key={i.id} active={picked.includes(i.id)} onClick={() => toggle(i.id)}>{itemName(i, i18n.language as "ar" | "fr")}</Chip>)}
            </div>
          </Field>
        )}
        <Field label={`${t("common.note")} (${t("common.optional")})`}><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function BookingActions({ appt, queueOn, staff, items, onClose, onEdit, onDone }: {
  appt: Appointment;
  queueOn: boolean;
  staff: Staff[];
  items: Map<string, Item>;
  onClose: () => void;
  onEdit: () => void;
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation();
  const s = staff.find((x) => x.id === appt.staff_id);
  const act = async (fn: () => Promise<unknown>) => { if (await attempt(fn)) { play("tap"); onDone(); } };
  return (
    <Modal
      title={appt.customer_name}
      onClose={onClose}
      footer={appt.status === "booked" ? <Button variant="ghost" className="me-auto" onClick={onEdit}><Icon name="edit" className="size-4" /> {t("appointments.move")}</Button> : undefined}
    >
      <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-muted">{t("appointments.time")}</dt><dd className="num font-semibold">{appt.start_at.slice(11)} → {addMinutes(appt.start_at, appt.duration_min).slice(11)}</dd>
        {s && <><dt className="text-muted">{t("appointments.with")}</dt><dd className="font-semibold">{s.name}</dd></>}
        {appt.phone && <><dt className="text-muted">{t("common.phone")}</dt><dd className="num">{appt.phone}</dd></>}
        {appt.item_ids.length > 0 && <><dt className="text-muted">{t("queue.services")}</dt><dd>{appt.item_ids.map((id) => items.get(id)).filter(Boolean).map((i) => itemName(i!, i18n.language as "ar" | "fr")).join(" · ")}</dd></>}
        {appt.note && <><dt className="text-muted">{t("common.note")}</dt><dd>{appt.note}</dd></>}
        <dt className="text-muted">{t("common.status")}</dt><dd className="font-semibold">{t(`appointments.status.${appt.status}`)}</dd>
      </dl>
      {appt.status === "booked" && (
        <div className="grid gap-2">
          <Button variant="primary" size="lg" onClick={() => act(() => arriveAppointment(ctx(), actor(), appt.id, { toQueue: queueOn }))}>
            {t("appointments.arrived")}{queueOn && <span className="text-sm font-normal opacity-80"> · {t("appointments.toQueue")}</span>}
          </Button>
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={() => act(() => setAppointmentStatus(ctx(), actor(), appt.id, "no_show"))}>{t("appointments.noShow")}</Button>
            <Button variant="ghost" className="text-rose-700" onClick={() => act(() => setAppointmentStatus(ctx(), actor(), appt.id, "cancelled"))}>{t("appointments.cancel")}</Button>
          </div>
        </div>
      )}
      {appt.status === "arrived" && !queueOn && (
        <Button variant="primary" size="lg" className="w-full" onClick={() => act(() => setAppointmentStatus(ctx(), actor(), appt.id, "done"))}>{t("appointments.markDone")}</Button>
      )}
    </Modal>
  );
}
