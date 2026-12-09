import type { Db } from "./db/types";
import { newId } from "./util";

export async function audit(
  db: Db,
  entry: {
    staffId: string | null;
    action: string;
    entity: string;
    entityId?: string | null;
    before?: unknown;
    after?: unknown;
    now: string;
  },
): Promise<void> {
  await db.execute(
    `INSERT INTO audit_log (id, staff_id, action, entity, entity_id, before_json, after_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      newId(),
      entry.staffId,
      entry.action,
      entry.entity,
      entry.entityId ?? null,
      entry.before === undefined ? null : JSON.stringify(entry.before),
      entry.after === undefined ? null : JSON.stringify(entry.after),
      entry.now,
    ],
  );
}

export interface AuditRow {
  id: string;
  staff_id: string | null;
  staff_name: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  before_json: string | null;
  after_json: string | null;
  created_at: string;
}

export function listAudit(db: Db, limit = 200, offset = 0): Promise<AuditRow[]> {
  return db.select<AuditRow>(
    `SELECT a.*, s.name AS staff_name FROM audit_log a LEFT JOIN staff s ON s.id = a.staff_id
     ORDER BY a.created_at DESC LIMIT ? OFFSET ?`,
    [limit, offset],
  );
}
