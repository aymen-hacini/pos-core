/**
 * npm run stress: 50,000 orders in every edition, on a database file with the
 * app's own settings. Each edition runs in its own process.
 *
 *   npm run stress                                  every edition, 50,000 orders
 *   STRESS_ORDERS=2000 npm run stress -- --project cafe
 *
 * Set STRESS_OUT to a folder to keep the reports and the databases.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { EditionId } from "../../src/core/editions";
import { openNodeDb } from "../support/node-db";
import { simulate } from "./simulate";

const edition = process.env.STRESS_EDITION as EditionId;
const orders = Number(process.env.STRESS_ORDERS ?? 50_000);
const perDay = Number(process.env.STRESS_PER_DAY ?? 250);
const keep = process.env.STRESS_OUT;

it(`${edition}: ${orders} orders`, async () => {
  const dir = keep ?? mkdtempSync(join(tmpdir(), "pos-stress-"));
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const file = join(dir, `${edition}.db`);
  for (const f of [file, `${file}-wal`, `${file}-shm`]) rmSync(f, { force: true });
  const db = openNodeDb(file);
  try {
    const starter = JSON.parse(readFileSync(new URL("../../src/data/starter-grocery.json", import.meta.url), "utf8"));
    const report = await simulate(db, { edition, orders, perDay, starter });
    await db.executeBatch("PRAGMA wal_checkpoint(TRUNCATE)");
    const size = Math.round(statSync(file).size / 1e6);
    if (keep) writeFileSync(join(dir, `${edition}.json`), JSON.stringify({ ...report, megabytes: size }, null, 2));
    const slow = report.screens.filter((s) => s.ms > 300).map((s) => `${s.name} ${s.ms} ms`);
    console.log(`${edition}: ${report.orders} orders, ${report.days} days, ${size} MB, ${report.seconds} s; sale ${report.sale.first} ms -> ${report.sale.last} ms${slow.length ? `; slow: ${slow.join(", ")}` : ""}`);
    expect(report.problems).toEqual([]);
    expect(report.mismatches).toEqual([]);
    expect(report.orders).toBe(orders);
  } finally {
    db.close();
    if (!keep) rmSync(dir, { recursive: true, force: true });
  }
}, 3_600_000);
