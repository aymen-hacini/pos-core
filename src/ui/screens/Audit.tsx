import { useTranslation } from "react-i18next";
import { listAudit } from "../../core/audit";
import { fmtDateTime, Page, Table, useLoad } from "../components/kit";
import { ctx } from "../store";

function brief(json: string | null): string {
  if (!json) return "";
  try {
    const v = JSON.parse(json) as Record<string, unknown>;
    return Object.entries(v).filter(([, x]) => typeof x !== "object" || x === null).map(([k, x]) => `${k}: ${String(x)}`).join(", ");
  } catch {
    return json;
  }
}

export function Audit() {
  const { t } = useTranslation();
  const [rows] = useLoad(() => listAudit(ctx().db, 300), []);
  return (
    <Page title={t("audit.title")}>
      <Table head={[t("common.date"), t("audit.who"), t("audit.action"), t("audit.entity"), ""]}>
        {rows?.map((r) => (
          <tr key={r.id}>
            <td className="num whitespace-nowrap px-3 py-2">{fmtDateTime(r.created_at)}</td>
            <td className="px-3 py-2">{r.staff_name ?? "—"}</td>
            <td className="px-3 py-2 font-semibold">{t(`audit.actions.${r.action.replace(".", "_")}`, { defaultValue: r.action })}</td>
            <td className="px-3 py-2">{t(`audit.entities.${r.entity}`, { defaultValue: r.entity })}</td>
            <td className="px-3 py-2 text-xs text-muted">{brief(r.before_json)}{r.before_json && r.after_json ? " → " : ""}{brief(r.after_json)}</td>
          </tr>
        ))}
      </Table>
    </Page>
  );
}
