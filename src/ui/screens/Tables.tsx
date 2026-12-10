import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  addNumberedTables, countTables, deleteTable, freeTable, listTables, reserveTable, saveTable, seatTable,
  type DiningTable, type TableStatus,
} from "../../modules/tables";
import { cartCount, cartSubtotal, readTabs } from "../carts";
import { attempt, Button, cx, Field, Input, Modal, MoneyInput, Page, useLoad, useMoney } from "../components/kit";
import { Icon } from "../components/icons";
import { useHotkeys } from "../shortcuts";
import { play } from "../sound";
import { actor, ctx, useCan, usePos } from "../store";

const TONE: Record<TableStatus, { card: string; dot: string; chip: string }> = {
  free: { card: "bg-white ring-line hover:ring-emerald-400", dot: "bg-emerald-500", chip: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  occupied: { card: "bg-amber-50/70 ring-amber-200 hover:ring-amber-400", dot: "bg-amber-500", chip: "bg-amber-50 text-amber-900 ring-amber-200" },
  reserved: { card: "bg-sky-50/70 ring-sky-200 hover:ring-sky-400", dot: "bg-sky-500", chip: "bg-sky-50 text-sky-900 ring-sky-200" },
};

/** "12 min", "1 h 05" since the table changed status. */
function useSince(iso: string): string {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const min = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`;
}

/** The floor at a glance: free, occupied, reserved. Tap a table to seat, reserve, open its order or free it. */
export function Tables() {
  const { t } = useTranslation();
  const canManage = useCan("tables.manage");
  const [tables, reload] = useLoad(() => listTables(ctx()), []);
  const [open, setOpen] = useState<DiningTable | null>(null);
  const [edit, setEdit] = useState<Partial<DiningTable> | null>(null);
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState<TableStatus | "all">("all");
  const tabs = readTabs();
  const orderOf = (id: string) => tabs.tabs.find((c) => c.table?.id === id);
  const counts = countTables(tables ?? []);
  const shown = (tables ?? []).filter((x) => filter === "all" || x.status === filter);
  const areas = [...new Set(shown.map((x) => x.area))];

  useHotkeys([
    { keys: "1", run: () => setFilter("free") },
    { keys: "2", run: () => setFilter("occupied") },
    { keys: "3", run: () => setFilter("reserved") },
    { keys: "0", run: () => setFilter("all") },
  ]);

  return (
    <Page
      title={t("tables.title")}
      actions={canManage && (
        <>
          <Button onClick={() => setAdding(true)}>{t("tables.addMany")}</Button>
          <Button data-tour="table-add" variant="primary" onClick={() => setEdit({ seats: 4 })}><Icon name="plus" className="size-4" /> {t("tables.new")}</Button>
        </>
      )}
    >
      <div data-tour="table-counts" className="mb-5 flex flex-wrap gap-2">
        {(["all", "free", "occupied", "reserved"] as const).map((s, i) => (
          <button
            key={s}
            onClick={() => { play("tap"); setFilter(s); }}
            className={cx(
              "flex items-center gap-3 rounded-[var(--radius-box)] px-4 py-2.5 text-start ring-1 transition-all",
              filter === s ? "bg-ink text-white ring-ink" : s === "all" ? "bg-white ring-line hover:ring-slate-300" : cx(TONE[s].chip, "hover:brightness-95"),
            )}
          >
            {s !== "all" && <span className={cx("size-2.5 rounded-full", TONE[s].dot)} />}
            <span>
              <span className="num block text-2xl leading-tight font-bold">{s === "all" ? counts.total : counts[s]}</span>
              <span className={cx("block text-xs font-semibold", filter === s ? "text-white/70" : "opacity-80")}>{t(s === "all" ? "tables.all" : `tables.status.${s}`)}</span>
            </span>
            <kbd className="ms-1 hidden opacity-50 lg:inline-flex">{(i + 4) % 4}</kbd>
          </button>
        ))}
      </div>

      {tables && !tables.length && (
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <span className="grid size-16 place-items-center rounded-2xl bg-white text-brand-700 ring-1 ring-line"><Icon name="tables" className="size-8" /></span>
          <p className="max-w-sm text-muted">{t("tables.empty")}</p>
          {canManage && <Button variant="primary" onClick={() => setAdding(true)}>{t("tables.addMany")}</Button>}
        </div>
      )}

      {areas.map((area) => (
        <section key={area} className="mb-6">
          {areas.length > 1 && <h2 className="mb-2 text-sm font-bold text-muted">{area || t("tables.mainRoom")}</h2>}
          <div data-tour={area === areas[0] ? "table-grid" : undefined} className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
            {shown.filter((x) => x.area === area).map((tb) => (
              <TableCard key={tb.id} table={tb} order={orderOf(tb.id)} onClick={() => { play("tap"); setOpen(tb); }} />
            ))}
          </div>
        </section>
      ))}

      {open && (
        <TableActions
          table={open}
          hasOrder={!!orderOf(open.id)?.lines.length}
          canManage={canManage}
          onClose={() => setOpen(null)}
          onEdit={() => { setEdit(open); setOpen(null); }}
          onDone={() => { setOpen(null); reload(); }}
        />
      )}
      {edit && <TableEditor value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {adding && <AddTables onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />}
    </Page>
  );
}

function TableCard({ table, order, onClick }: { table: DiningTable; order?: ReturnType<typeof readTabs>["tabs"][number]; onClick: () => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const since = useSince(table.status_since);
  const tone = TONE[table.status];
  return (
    <button onClick={onClick} className={cx("group relative flex h-[132px] flex-col justify-between rounded-[var(--radius-box)] p-3.5 text-start ring-1 transition-all hover:-translate-y-0.5 hover:shadow-md hover:shadow-ink/5 active:scale-[.98]", tone.card)}>
      <span className="flex items-start justify-between gap-2">
        <span className="text-3xl leading-none font-bold tracking-tight">{table.name}</span>
        <span className="flex items-center gap-1 text-xs text-muted"><Icon name="customers" className="size-3.5" /><span className="num">{table.seats}</span></span>
      </span>
      <span className="space-y-0.5">
        {table.status === "occupied" && (
          <>
            {order && order.lines.length > 0
              ? <span className="num block font-bold text-amber-900">{money(cartSubtotal(order))} <span className="text-xs font-normal text-amber-800/80">· {cartCount(order)}</span></span>
              : <span className="block text-sm text-amber-800/80">{t("tables.noOrder")}</span>}
            <span className="block text-xs text-amber-800/80">{t("tables.since", { time: since })}</span>
          </>
        )}
        {table.status === "reserved" && (
          <>
            <span className="block truncate font-semibold text-sky-900">{table.reserved_name}</span>
            <span className="num block text-xs text-sky-800/80">{table.reserved_at || "—"}</span>
          </>
        )}
        {table.status === "free" && <span className="block text-sm text-muted">{t("tables.tapToSeat")}</span>}
        <span className="flex items-center gap-1.5 pt-0.5 text-xs font-semibold">
          <span className={cx("size-2 rounded-full", tone.dot)} />
          {t(`tables.status.${table.status}`)}
        </span>
      </span>
    </button>
  );
}

function TableActions({ table, hasOrder, canManage, onClose, onEdit, onDone }: {
  table: DiningTable;
  hasOrder: boolean;
  canManage: boolean;
  onClose: () => void;
  onEdit: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [reserving, setReserving] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [at, setAt] = useState("");
  const toOrder = () => {
    usePos.setState({ pendingTable: { id: table.id, name: table.name } });
    usePos.getState().go("checkout");
  };
  const seat = async () => {
    if (await attempt(() => seatTable(ctx(), actor(), table.id))) { play("add"); toOrder(); }
  };
  const free = async () => {
    if (await attempt(() => freeTable(ctx(), actor(), table.id))) { play("remove"); onDone(); }
  };
  const reserve = async () => {
    if (await attempt(() => reserveTable(ctx(), actor(), table.id, { name, phone, at }), t("common.saved"))) onDone();
  };

  return (
    <Modal
      title={t("tables.tableN", { name: table.name })}
      onClose={onClose}
      footer={canManage ? <Button variant="ghost" className="me-auto" onClick={onEdit}><Icon name="edit" className="size-4" /> {t("common.edit")}</Button> : undefined}
    >
      {reserving ? (
        <div className="space-y-3">
          <Field label={t("tables.reservedFor")}><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("tables.time")}><Input dir="ltr" type="time" value={at} onChange={(e) => setAt(e.target.value)} /></Field>
            <Field label={`${t("common.phone")} (${t("common.optional")})`}><Input dir="ltr" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          </div>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setReserving(false)}>{t("common.back")}</Button>
            <Button variant="primary" disabled={!name.trim()} onClick={reserve}>{t("tables.reserve")}</Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-2">
          {table.status === "reserved" && (
            <div className="mb-1 rounded-xl bg-sky-50 p-3 text-sm text-sky-900 ring-1 ring-sky-200">
              <b>{table.reserved_name}</b>
              {table.reserved_at && <span className="num"> · {table.reserved_at}</span>}
              {table.reserved_phone && <span className="num"> · {table.reserved_phone}</span>}
            </div>
          )}
          {table.status === "occupied" ? (
            <>
              <Button variant="primary" size="lg" onClick={toOrder}><Icon name="checkout" className="size-5" /> {t("tables.openOrder")}</Button>
              <Button size="lg" disabled={hasOrder} onClick={free}>{t("tables.free")}</Button>
              {hasOrder && <p className="text-xs text-muted">{t("tables.payFirst")}</p>}
            </>
          ) : (
            <>
              <Button variant="primary" size="lg" onClick={seat}><Icon name="customers" className="size-5" /> {t(table.status === "reserved" ? "tables.arrived" : "tables.seat")}</Button>
              {table.status === "free" && <Button size="lg" onClick={() => setReserving(true)}>{t("tables.reserve")}</Button>}
              {table.status === "reserved" && <Button size="lg" variant="ghost" className="text-rose-700" onClick={free}>{t("tables.cancelReservation")}</Button>}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

function TableEditor({ value, onClose, onSaved }: { value: Partial<DiningTable>; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(value.name ?? "");
  const [seats, setSeats] = useState<number | null>(value.seats ?? 4);
  const [area, setArea] = useState(value.area ?? "");
  return (
    <Modal
      title={value.id ? t("common.edit") : t("tables.new")}
      onClose={onClose}
      footer={<>
        {value.id && <Button variant="ghost" className="me-auto text-rose-600" onClick={async () => { if (await attempt(() => deleteTable(ctx(), actor(), value.id!))) onSaved(); }}>{t("common.delete")}</Button>}
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" disabled={!name.trim() || !seats} onClick={async () => {
          if (await attempt(() => saveTable(ctx(), actor(), { id: value.id, name, seats: seats ?? 4, area }), t("common.saved"))) onSaved();
        }}>{t("common.save")}</Button>
      </>}
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("tables.name")}><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="12" /></Field>
          <Field label={t("tables.seats")}><MoneyInput value={seats} onChange={setSeats} /></Field>
        </div>
        <Field label={`${t("tables.area")} (${t("common.optional")})`} hint={t("tables.areaHint")}><Input value={area} onChange={(e) => setArea(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function AddTables({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [count, setCount] = useState<number | null>(10);
  const [seats, setSeats] = useState<number | null>(4);
  const save = async () => {
    let n = 0;
    if (await attempt(async () => { n = await addNumberedTables(ctx(), actor(), count ?? 0, seats ?? 4); })) {
      usePos.getState().toast("ok", t("tables.added", { count: n }));
      onDone();
    }
  };
  return (
    <Modal
      title={t("tables.addMany")}
      onClose={onClose}
      footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" disabled={!count} onClick={save}>{t("common.add")}</Button></>}
    >
      <div className="space-y-3">
        <p className="text-sm text-muted">{t("tables.addManyHint")}</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("tables.howMany")}><MoneyInput autoFocus value={count} onChange={setCount} onEnter={save} /></Field>
          <Field label={t("tables.seats")}><MoneyInput value={seats} onChange={setSeats} onEnter={save} /></Field>
        </div>
      </div>
    </Modal>
  );
}
