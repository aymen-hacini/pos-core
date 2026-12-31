import { useState } from "react";
import { useTranslation } from "react-i18next";
import { backupNow, isTauri } from "../../adapters/tauri-db";
import { isolateNumbers } from "../../core/bidi";
import { DENOMINATIONS, sumDenominations, type DenominationCount } from "../../core/money";
import { zReport, type ZReport } from "../../core/reports";
import { addCashMovement, cashBreakdown, closeShift, listCashMovements, listShifts, openShift } from "../../core/shifts";
import { kickDrawer } from "../../printing/printer";
import { attempt, Badge, Button, Card, cx, Field, fmtDateTime, fmtTime, Input, Modal, MoneyInput, Page, Stat, Table, useLoad, useMoney } from "../components/kit";
import { Icon } from "../components/icons";
import { printZ } from "../print";
import { actor, ctx, useCan, usePos } from "../store";

export function ShiftScreen() {
  const { t } = useTranslation();
  const shift = usePos((s) => s.shift);
  const [viewZ, setViewZ] = useState<string | null>(null);
  return (
    <Page title={t("shift.title")}>
      <div className="space-y-5">
        {shift ? <OpenShift onClosed={(id) => setViewZ(id)} /> : <OpenForm />}
        <History onView={setViewZ} />
      </div>
      {viewZ && <ZModal shiftId={viewZ} onClose={() => setViewZ(null)} />}
    </Page>
  );
}

function OpenForm() {
  const { t } = useTranslation();
  const canOpen = useCan("shift.open");
  const [float, setFloat] = useState<number | null>(null);
  return (
    <Card tour="open-shift" title={t("shift.open")}>
      <div className="flex max-w-md items-end gap-3">
        <Field label={t("shift.openingFloat")}>
          <MoneyInput autoFocus value={float} onChange={setFloat} className="h-12 text-xl" />
        </Field>
        <Button
          variant="primary"
          size="lg"
          disabled={!canOpen || float === null || float < 0}
          onClick={async () => {
            if (await attempt(() => openShift(ctx(), actor(), float ?? 0))) {
              await usePos.getState().refreshShift();
              usePos.getState().go("checkout");
            }
          }}
        >
          {t("shift.open")}
        </Button>
      </div>
    </Card>
  );
}

function OpenShift({ onClosed }: { onClosed: (shiftId: string) => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const shift = usePos((s) => s.shift)!;
  const seeExpected = useCan("reports.view");
  const canMove = useCan("cash.move");
  const canClose = useCan("shift.close");
  const [cash, reloadCash] = useLoad(() => cashBreakdown(ctx().db, shift.id), [shift.id]);
  const [z] = useLoad(() => zReport(ctx(), shift.id), [shift.id, cash]);
  const [moves, reloadMoves] = useLoad(() => listCashMovements(ctx(), shift.id), [shift.id]);
  const [moving, setMoving] = useState<"in" | "out" | null>(null);
  const [closing, setClosing] = useState(false);

  return (
    <>
      <div className="grid gap-3 md:grid-cols-4">
        <Stat label={t("shift.openedAt")} value={fmtTime(shift.opened_at)} />
        <Stat label={t("shift.openingFloat")} value={money(shift.opening_float)} />
        <Stat label={`${t("shift.sales")} (${z?.summary.saleCount ?? 0})`} value={money(z?.summary.net ?? 0)} />
        {seeExpected && <Stat label={t("shift.expected")} value={money(cash?.expected ?? 0)} />}
      </div>
      <Card
        tour="cash-moves"
        title={t("shift.movements")}
        actions={
          <>
            <Button hotkey="Alt+I" disabled={!canMove} onClick={() => setMoving("in")}><Icon name="plus" className="size-4" /> {t("shift.cashIn")}</Button>
            <Button hotkey="Alt+O" disabled={!canMove} onClick={() => setMoving("out")}><Icon name="minus" className="size-4" /> {t("shift.cashOut")}</Button>
            <Button hotkey="Alt+F" data-tour="close-shift" variant="danger" disabled={!canClose} onClick={() => setClosing(true)}>{t("shift.close")}</Button>
          </>
        }
      >
        {!moves?.length ? (
          <p className="text-muted">{t("common.none")}</p>
        ) : (
          <ul className="divide-y divide-line">
            {moves.map((m) => (
              <li key={m.id} className="flex justify-between py-2">
                <span>{fmtTime(m.created_at)} · {isolateNumbers(m.reason)} · <span className="text-muted">{m.staff_name}</span></span>
                <span className={cx("num font-semibold", m.kind === "out" ? "text-rose-700" : "text-emerald-700")}>{m.kind === "out" ? "−" : "+"}{money(m.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {moving && (
        <MoveDialog
          kind={moving}
          onClose={() => setMoving(null)}
          onDone={() => { setMoving(null); reloadMoves(); reloadCash(); }}
        />
      )}
      {closing && (
        <CloseDialog
          expected={seeExpected ? cash?.expected ?? null : null}
          onClose={() => setClosing(false)}
          onDone={async (id) => {
            setClosing(false);
            await usePos.getState().refreshShift();
            if (isTauri()) backupNow(usePos.getState().backupDir || null).catch((e) => console.error("backup failed", e));
            void printZ(id);
            onClosed(id);
          }}
        />
      )}
    </>
  );
}

function MoveDialog({ kind, onClose, onDone }: { kind: "in" | "out"; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  return (
    <Modal
      title={kind === "in" ? t("shift.cashIn") : t("shift.cashOut")}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={!amount || amount <= 0 || !reason.trim()} onClick={async () => {
            if (await attempt(() => addCashMovement(ctx(), actor(), { kind, amount: amount ?? 0, reason }))) {
              void kickDrawer(usePos.getState().printer);
              onDone();
            }
          }}>{t("common.save")}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t("common.amount")}><MoneyInput autoFocus value={amount} onChange={setAmount} className="h-12 text-xl" /></Field>
        <Field label={t("common.reason")}><Input placeholder={t("shift.reasonPlaceholder")} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

/** Blind count for cashiers: the expected amount is only shown to roles that can see reports. */
function CloseDialog({ expected, onClose, onDone }: { expected: number | null; onClose: () => void; onDone: (shiftId: string) => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const [counts, setCounts] = useState<DenominationCount[]>(DENOMINATIONS.map((d) => ({ ...d, count: 0 })));
  const [busy, setBusy] = useState(false);
  const counted = sumDenominations(counts);
  const diff = expected === null ? null : counted - expected;
  const setCount = (i: number, count: number) => setCounts(counts.map((c, j) => (j === i ? { ...c, count: Math.max(0, count) } : c)));

  const group = (kind: "note" | "coin") => (
    <div className="space-y-2">
      <div className="font-semibold text-muted">{kind === "note" ? t("shift.notes") : t("shift.coins")}</div>
      {counts.map((c, i) => c.kind === kind && (
        <div key={`${c.kind}${c.value}`} className="flex items-center gap-2" dir="ltr">
          <span className="num w-20 font-bold">{c.value}</span>
          <Button size="sm" onClick={() => setCount(i, c.count - 1)}>−</Button>
          <Input autoFocus={i === 0} inputMode="numeric" className="num w-20 text-center" value={c.count || ""} placeholder="0" onChange={(e) => setCount(i, Number(e.target.value.replace(/\D/g, "")) || 0)} />
          <Button size="sm" onClick={() => setCount(i, c.count + 1)}>+</Button>
          <span className="num ms-auto text-sm text-muted">{money(c.value * c.count)}</span>
        </div>
      ))}
    </div>
  );

  return (
    <Modal
      wide
      title={t("shift.countCash")}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button data-primary variant="danger" size="lg" disabled={busy} onClick={async () => {
            setBusy(true);
            let id = "";
            const ok = await attempt(async () => { id = (await closeShift(ctx(), actor(), { counts })).shiftId; });
            setBusy(false);
            if (ok) onDone(id);
          }}>{t("shift.close")}</Button>
        </>
      }
    >
      <div className="grid gap-6 md:grid-cols-2">
        {group("note")}
        {group("coin")}
      </div>
      <div className="mt-5 grid gap-3 md:grid-cols-3">
        <Stat label={t("shift.counted")} value={money(counted)} />
        {expected !== null && <Stat label={t("shift.expected")} value={money(expected)} />}
        {diff !== null && <Stat label={t("shift.difference")} value={money(diff)} tone={diff === 0 ? "good" : "bad"} />}
      </div>
    </Modal>
  );
}

function History({ onView }: { onView: (id: string) => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const shift = usePos((s) => s.shift);
  const [rows] = useLoad(() => listShifts(ctx(), 30), [shift?.id]);
  return (
    <Card tour="shift-history" title={t("shift.history")}>
      <Table head={[t("common.date"), t("shift.openedBy"), t("shift.counted"), t("shift.expected"), t("shift.difference"), ""]}>
        {rows?.filter((r) => r.closed_at).map((r) => {
          const diff = (r.counted_cash ?? 0) - (r.expected_cash ?? 0);
          return (
            <tr key={r.id}>
              <td className="num px-3 py-2">{fmtDateTime(r.opened_at)} → {fmtTime(r.closed_at!)}</td>
              <td className="px-3 py-2">{r.opened_by_name}{r.closed_by_name && r.closed_by_name !== r.opened_by_name ? ` / ${r.closed_by_name}` : ""}</td>
              <td className="num px-3 py-2">{money(r.counted_cash ?? 0)}</td>
              <td className="num px-3 py-2">{money(r.expected_cash ?? 0)}</td>
              <td className="px-3 py-2"><Badge tone={diff === 0 ? "green" : "red"}>{money(diff)}</Badge></td>
              <td className="px-3 py-2 text-end"><Button size="sm" onClick={() => onView(r.id)}>{t("shift.zReport")}</Button></td>
            </tr>
          );
        })}
      </Table>
    </Card>
  );
}

export function ZModal({ shiftId, onClose }: { shiftId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [z] = useLoad<ZReport>(() => zReport(ctx(), shiftId), [shiftId]);
  const money = useMoney();
  if (!z) return null;
  const diff = z.cash.difference;
  return (
    <Modal wide title={`${t("shift.zReport")} · ${z.shift.business_date}`} onClose={onClose} footer={<Button hotkey="Ctrl+P" variant="primary" onClick={() => printZ(shiftId)}><Icon name="print" className="size-4" /> {t("shift.printZ")}</Button>}>
      <div className="grid gap-3 md:grid-cols-4">
        <Stat label={`${t("reports.sales")} (${z.summary.saleCount})`} value={money(z.summary.netSales)} />
        <Stat label={`${t("reports.refunds")} (${z.summary.refundCount})`} value={money(z.summary.refundTotal)} />
        <Stat label={t("reports.net")} value={money(z.summary.net)} />
        {diff !== null && <Stat label={t("shift.difference")} value={money(diff)} tone={diff === 0 ? "good" : "bad"} />}
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <Card title={t("reports.byPayment")}>
          {z.payments.map((p) => <div key={p.method} className="flex justify-between"><span>{t(`checkout.${p.method}`)}</span><span className="num">{money(p.amount)}</span></div>)}
          {z.credit.repaymentsCash + z.credit.repaymentsTransfer > 0 && (
            <div className="flex justify-between text-sm text-muted"><span>{t("receipt.repayments")}</span><span className="num">{money(z.credit.repaymentsCash + z.credit.repaymentsTransfer)}</span></div>
          )}
        </Card>
        <Card title={t("shift.expected")}>
          <div className="space-y-1 text-sm">
            <div className="flex justify-between"><span>{t("receipt.openingFloat")}</span><span className="num">{money(z.cash.openingFloat)}</span></div>
            <div className="flex justify-between"><span>+ {t("receipt.cashSales")}</span><span className="num">{money(z.cash.cashSales)}</span></div>
            {z.cash.cashRefunds > 0 && <div className="flex justify-between"><span>− {t("receipt.cashRefunds")}</span><span className="num">{money(z.cash.cashRefunds)}</span></div>}
            {z.cash.cashRepayments > 0 && <div className="flex justify-between"><span>+ {t("receipt.repayments")}</span><span className="num">{money(z.cash.cashRepayments)}</span></div>}
            {z.cash.cashIn > 0 && <div className="flex justify-between"><span>+ {t("receipt.cashIn")}</span><span className="num">{money(z.cash.cashIn)}</span></div>}
            {z.cash.cashOut > 0 && <div className="flex justify-between"><span>− {t("receipt.cashOut")}</span><span className="num">{money(z.cash.cashOut)}</span></div>}
            <div className="flex justify-between border-t pt-1 font-bold"><span>{t("shift.expected")}</span><span className="num">{money(z.cash.expected)}</span></div>
            {z.cash.counted !== null && <div className="flex justify-between font-bold"><span>{t("shift.counted")}</span><span className="num">{money(z.cash.counted)}</span></div>}
          </div>
        </Card>
        <Card title={t("reports.byStaff")}>
          {z.byStaff.filter((s) => s.key).map((s) => <div key={s.key} className="flex justify-between"><span>{s.label}</span><span className="num">{money(s.amount)}</span></div>)}
        </Card>
        <Card title={t("reports.byItem")}>
          {z.topItems.map((s) => <div key={s.key ?? "x"} className="flex justify-between gap-2"><span className="truncate">{s.label} ×{s.qty}</span><span className="num">{money(s.amount)}</span></div>)}
        </Card>
      </div>
    </Modal>
  );
}
