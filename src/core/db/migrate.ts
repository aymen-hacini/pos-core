import type { Db } from "./types";
import type { Migration, ModuleRegistry } from "../modules";
import { CORE_SCHEMA_V1, CORE_SCHEMA_V2, CORE_SCHEMA_V3, CORE_SCHEMA_V4, CORE_SCHEMA_V5, CORE_SCHEMA_V6, CORE_SCHEMA_V7, CORE_SCHEMA_V8, CORE_SCHEMA_V9 } from "./schema-core";

export const CORE_MIGRATIONS: Migration[] = [
  { id: "core/0001", sql: CORE_SCHEMA_V1 },
  { id: "core/0002", sql: CORE_SCHEMA_V2 },
  { id: "core/0003", sql: CORE_SCHEMA_V3 },
  { id: "core/0004", sql: CORE_SCHEMA_V4 },
  { id: "core/0005", sql: CORE_SCHEMA_V5 },
  { id: "core/0006", sql: CORE_SCHEMA_V6 },
  { id: "core/0007", sql: CORE_SCHEMA_V7 },
  { id: "core/0008", sql: CORE_SCHEMA_V8 },
  { id: "core/0009", sql: CORE_SCHEMA_V9 },
];

/**
 * Applies core migrations, then every registered module's migrations, each in
 * its own transaction. Already-applied ids are skipped. Order is stable: core
 * first, then modules in registry order, each module's list in order.
 */
export async function migrate(db: Db, registry: ModuleRegistry): Promise<string[]> {
  await db.executeBatch(
    "CREATE TABLE IF NOT EXISTS schema_migration (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
  );
  const applied = new Set(
    (await db.select<{ id: string }>("SELECT id FROM schema_migration")).map((r) => r.id),
  );
  const all = [...CORE_MIGRATIONS, ...registry.all().flatMap((m) => m.migrations)];
  const ran: string[] = [];
  for (const m of all) {
    if (applied.has(m.id)) continue;
    await db.transaction(async (tx) => {
      await tx.executeBatch(m.sql);
      await tx.execute("INSERT INTO schema_migration (id, applied_at) VALUES (?, ?)", [
        m.id,
        new Date().toISOString(),
      ]);
    });
    ran.push(m.id);
  }
  return ran;
}
