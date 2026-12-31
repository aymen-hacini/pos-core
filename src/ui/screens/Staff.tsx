import { useState } from "react";
import { useTranslation } from "react-i18next";
import { itemName, listCategories, listItems } from "../../core/catalog";
import { can, ROLES, setPermission, type Role } from "../../core/permissions";
import { createStaff, deleteStaff, listStaff, updateStaff, type Staff } from "../../core/staff";
import { deleteRule, listRules, saveRule, SERVICES_KEY } from "../../modules/services";
import { attempt, Badge, Button, Card, cx, Field, Input, Modal, MoneyInput, Page, Select, Table, Toggle, useLoad, useMoney, rowProps } from "../components/kit";
import { Icon } from "../components/icons";
import { actor, ctx, useCan, usePos } from "../store";

const COLORS = ["#2563eb", "#16a34a", "#9333ea", "#ea580c", "#db2777", "#0891b2", "#ca8a04", "#0f172a"];

export function StaffScreen() {
  const { t } = useTranslation();
  const servicesOn = usePos((s) => s.modules.has(SERVICES_KEY));
  const isOwner = usePos((s) => s.user?.role === "owner");
  const canRules = useCan("services.commissions.manage");
  const [staff, reload] = useLoad(() => listStaff(ctx(), { includeInactive: true }), []);
  const [editing, setEditing] = useState<Partial<Staff> | null>(null);

  return (
    <Page title={t("staff.title")} actions={<Button hotkey="Alt+N|Insert" data-tour="staff-add" variant="primary" onClick={() => setEditing({ role: "staff" })}><Icon name="plus" className="size-4" /> {t("staff.new")}</Button>}>
      <div className="space-y-5">
        <Table tour="staff-table" head={[t("common.name"), t("staff.role"), t("staff.pin"), t("common.status")]}>
          {staff?.map((s) => (
            <tr key={s.id} {...rowProps(() => setEditing(s))}>
              <td className="px-3 py-2 font-semibold"><span className="me-2 inline-block size-3 rounded-full" style={{ background: s.color }} />{s.name}</td>
              <td className="px-3 py-2">{t(`staff.roles.${s.role}`)}</td>
              <td className="px-3 py-2">{s.has_pin ? "••••" : "—"}</td>
              <td className="px-3 py-2">{s.active ? <Badge tone="green">{t("common.active")}</Badge> : <Badge>{t("common.inactive")}</Badge>}</td>
            </tr>
          ))}
        </Table>
        {servicesOn && canRules && <Commissions staff={(staff ?? []).filter((s) => s.active)} />}
        {isOwner && <Permissions />}
      </div>
      {editing && <StaffEditor value={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </Page>
  );
}

function StaffEditor({ value, onClose, onSaved }: { value: Partial<Staff>; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const isOwner = usePos((s) => s.user?.role === "owner");
  const [name, setName] = useState(value.name ?? "");
  const [role, setRole] = useState<Role>(value.role ?? "staff");
  const [pin, setPin] = useState("");
  const [color, setColor] = useState(value.color ?? COLORS[0]!);
  const [language, setLanguage] = useState<"ar" | "fr" | "">(value.language ?? "");
  const [active, setActive] = useState(value.active === undefined ? true : value.active === 1);
  const roles = ROLES.filter((r) => r !== "owner" || isOwner);

  return (
    <Modal
      title={value.id ? value.name! : t("staff.new")}
      onClose={onClose}
      footer={
        <>
          {value.id && value.role !== "owner" && (
            <Button variant="ghost" className="me-auto text-rose-600" onClick={async () => { if (await attempt(() => deleteStaff(ctx(), actor(), value.id!))) onSaved(); }}>{t("common.delete")}</Button>
          )}
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={!name.trim() || (pin !== "" && !/^\d{4,6}$/.test(pin))} onClick={async () => {
            const lang = language || null;
            const ok = await attempt(() => value.id
              ? updateStaff(ctx(), actor(), value.id, { name, role, color, language: lang, active, ...(pin ? { pin } : {}) })
              : createStaff(ctx(), actor(), { name, role, color, language: lang, pin: pin || null }), t("common.saved"));
            if (ok) onSaved();
          }}>{t("common.save")}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t("common.name")}><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("staff.role")}>
            <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {roles.map((r) => <option key={r} value={r}>{t(`staff.roles.${r}`)}</option>)}
            </Select>
          </Field>
          <Field label={t("staff.language")}>
            <Select value={language} onChange={(e) => setLanguage(e.target.value as "ar" | "fr" | "")}>
              <option value="">—</option>
              <option value="ar">العربية</option>
              <option value="fr">Français</option>
            </Select>
          </Field>
        </div>
        <Field label={value.id ? t("staff.changePin") : t("staff.pin")} hint={t("staff.pinHint")}>
          <Input type="password" inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
        </Field>
        <Field label={t("common.color")}>
          <div className="flex gap-2">
            {COLORS.map((c) => <button key={c} onClick={() => setColor(c)} className={cx("size-8 rounded-full border-4", color === c ? "border-ink" : "border-white")} style={{ background: c }} />)}
          </div>
        </Field>
        {value.id && <Toggle checked={active} onChange={setActive} label={t("common.active")} />}
      </div>
    </Modal>
  );
}

function Commissions({ staff }: { staff: Staff[] }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as "ar" | "fr";
  const money = useMoney();
  const [rules, reload] = useLoad(() => listRules(ctx()), []);
  const [cats] = useLoad(() => listCategories(ctx()), []);
  const [items] = useLoad(() => listItems(ctx()), []);
  const [adding, setAdding] = useState(false);
  const [staffId, setStaffId] = useState("");
  const [target, setTarget] = useState("");
  const [type, setType] = useState<"percent" | "fixed">("percent");
  const [value, setValue] = useState<number | null>(50);
  const name = (both: string | null) => (both ? (lang === "ar" ? both.split(" | ")[1] ?? both : both.split(" | ")[0]) : null);

  return (
    <Card tour="commissions" title={t("staff.commissions")} actions={<Button hotkey="Alt+C" size="sm" onClick={() => setAdding(true)}><Icon name="plus" className="size-4" /> {t("staff.newRule")}</Button>}>
      <p className="mb-3 text-xs text-muted">{t("staff.rulesHint")}</p>
      <Table head={[t("staff.ruleStaff"), t("staff.ruleTarget"), t("staff.value"), ""]}>
        {rules?.map((r) => (
          <tr key={r.id}>
            <td className="px-3 py-2">{r.staff_name ?? t("staff.everyone")}</td>
            <td className="px-3 py-2">{name(r.item_name) ?? name(r.category_name) ?? t("staff.everything")}</td>
            <td className="num px-3 py-2 font-semibold">{r.type === "percent" ? `${r.value}%` : money(r.value)}</td>
            <td className="px-3 py-2 text-end"><Button size="sm" variant="ghost" className="text-rose-600" onClick={async () => { if (await attempt(() => deleteRule(ctx(), actor(), r.id))) reload(); }}>✕</Button></td>
          </tr>
        ))}
      </Table>
      {adding && (
        <Modal
          title={t("staff.newRule")}
          onClose={() => setAdding(false)}
          footer={<><Button onClick={() => setAdding(false)}>{t("common.cancel")}</Button><Button variant="primary" disabled={value === null} onClick={async () => {
            const [kind, id] = target.split(":");
            const ok = await attempt(() => saveRule(ctx(), actor(), {
              staff_id: staffId || null,
              item_id: kind === "item" ? id! : null,
              category_id: kind === "cat" ? id! : null,
              type,
              value: value ?? 0,
            }), t("common.saved"));
            if (ok) { setAdding(false); reload(); }
          }}>{t("common.save")}</Button></>}
        >
          <div className="space-y-3">
            <Field label={t("staff.ruleStaff")}>
              <Select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
                <option value="">{t("staff.everyone")}</option>
                {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <Field label={t("staff.ruleTarget")}>
              <Select value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">{t("staff.everything")}</option>
                <optgroup label={t("catalog.categories")}>
                  {cats?.map((c) => <option key={c.id} value={`cat:${c.id}`}>{lang === "ar" ? c.name_ar : c.name_fr}</option>)}
                </optgroup>
                <optgroup label={t("catalog.title")}>
                  {items?.map((i) => <option key={i.id} value={`item:${i.id}`}>{itemName(i, lang)}</option>)}
                </optgroup>
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("catalog.kind")}>
                <Select value={type} onChange={(e) => setType(e.target.value as "percent" | "fixed")}>
                  <option value="percent">{t("staff.percent")}</option>
                  <option value="fixed">{t("staff.fixed")}</option>
                </Select>
              </Field>
              <Field label={t("staff.value")}><MoneyInput value={value} onChange={setValue} /></Field>
            </div>
          </div>
        </Modal>
      )}
    </Card>
  );
}

const MATRIX_ACTIONS = [
  "sale.discount", "sale.price_override", "sale.void", "sale.refund", "sale.credit",
  "catalog.manage", "customer.adjust", "cash.move", "shift.close", "reports.view", "audit.view", "taxes.view",
];

function Permissions() {
  const { t } = useTranslation();
  const roles: Role[] = ["manager", "cashier"];
  const [matrix, reload] = useLoad(async () => {
    const m: Record<string, boolean> = {};
    for (const r of roles) for (const a of MATRIX_ACTIONS) m[`${r}|${a}`] = await can(ctx().db, r, a);
    return m;
  }, []);
  return (
    <Card tour="permissions" title={t("staff.permissions")}>
      <Table head={["", ...roles.map((r) => t(`staff.roles.${r}`))]}>
        {MATRIX_ACTIONS.map((a) => (
          <tr key={a}>
            <td className="px-3 py-2">{t(`staff.can.${a.replace(".", "_")}`)}</td>
            {roles.map((r) => (
              <td key={r} className="px-3 py-2">
                <input type="checkbox" className="size-5 accent-brand-600" checked={Boolean(matrix?.[`${r}|${a}`])} onChange={async (e) => { await attempt(() => setPermission(ctx().db, r, a, e.target.checked)); reload(); }} />
              </td>
            ))}
          </tr>
        ))}
      </Table>
    </Card>
  );
}
