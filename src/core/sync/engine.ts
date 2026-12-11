/**
 * One sync round: send this till's changes, then fetch everyone else's.
 * Sending first means a document number this till handed out is already in
 * the cloud before it compares numbers with what comes back.
 */
import type { Db } from "../db/types";
import { ackOutbox, applyRemote, readOutbox, type ApplyResult, type RowChange } from "./local";

export interface RemoteRow extends RowChange {
  seq: number;
}

/** What the sync engine needs from the cloud. Supabase in the app, an in-memory stand-in in tests. */
export interface SyncRemote {
  push(changes: RowChange[]): Promise<void>;
  /** Rows changed by other tills after `after`, oldest first. */
  pull(after: number, limit: number): Promise<RemoteRow[]>;
}

export interface SyncReport extends ApplyResult {
  pushed: number;
  pulled: number;
}

const PUSH_BATCH = 500;
const PULL_BATCH = 1000;

export async function syncOnce(db: Db, remote: SyncRemote, now: () => string): Promise<SyncReport> {
  const report: SyncReport = { pushed: 0, pulled: 0, applied: 0, renumbered: 0, parked: 0 };
  try {
    // Renumbering while applying can queue our own fixes, so go round until both sides are quiet (bounded).
    for (let round = 0; round < 3; round++) {
      for (;;) {
        const batch = await readOutbox(db, PUSH_BATCH);
        if (!batch.marks.length) break;
        if (batch.changes.length) await remote.push(batch.changes);
        await ackOutbox(db, batch.marks);
        report.pushed += batch.changes.length;
      }
      const state = (await db.select<{ cursor: number }>("SELECT cursor FROM sync_state WHERE id = 1"))[0]!;
      const rows: RemoteRow[] = [];
      let after = state.cursor;
      for (;;) {
        const page = await remote.pull(after, PULL_BATCH);
        rows.push(...page);
        if (page.length) after = page[page.length - 1]!.seq;
        if (page.length < PULL_BATCH) break;
      }
      if (!rows.length) break;
      const r = await applyRemote(db, rows, after, now());
      report.pulled += rows.length;
      report.applied += r.applied;
      report.renumbered += r.renumbered;
      report.parked += r.parked;
      if (!r.renumbered) break;
    }
    await db.execute("UPDATE sync_state SET last_sync_at = ?, last_error = NULL WHERE id = 1", [now()]);
    return report;
  } catch (e) {
    await db.execute("UPDATE sync_state SET last_error = ? WHERE id = 1", [String((e as Error)?.message ?? e).slice(0, 300)]);
    throw e;
  }
}

/**
 * A cloud kept in memory, with the same rules as the Supabase one: one row per
 * (table, id), the latest write wins, every write gets the next sequence
 * number, and a till never gets its own writes back.
 */
export class MemoryCloud {
  private rows = new Map<string, RemoteRow & { device: string }>();
  private seq = 0;

  forDevice(device: string): SyncRemote {
    return {
      push: async (changes) => {
        for (const c of changes) {
          this.rows.set(`${c.entity}\u0000${c.entity_id}`, { ...structuredClone(c), seq: ++this.seq, device });
        }
      },
      pull: async (after, limit) =>
        [...this.rows.values()]
          .filter((r) => r.seq > after && r.device !== device)
          .sort((a, b) => a.seq - b.seq)
          .slice(0, limit)
          .map(({ device: _d, ...r }) => structuredClone(r)),
    };
  }

  get size(): number {
    return this.rows.size;
  }
}
