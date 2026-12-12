/**
 * Campaigns: a list of customers to message, and the message for each. The
 * shop sends them one by one from its own WhatsApp (wa.me links), or copies
 * the numbers into an SMS app. Customers who said no to offers are left out
 * (except kridi reminders, which are about their own account).
 */
import type { PosContext } from "../../core/context";
import type { Db } from "../../core/db/types";
import { requirePermission, type Actor } from "../../core/permissions";
import { isoNow, localDate, newId } from "../../core/util";
import { PROMOTIONS_MANAGE } from "./index";

export type Audience = "all" | "loyal" | "inactive" | "birthday" | "points" | "debt";

export interface CampaignTarget {
  customer_id: string;
  name: string;
  phone: string;
  visits: number;
  last_visit: string | null;
  points: number;
  balance: number;
  birthday: string | null;
  /** Already sent this campaign. */
  sent: number;
}

/**
 * Customers with a phone number for an audience:
 * - loyal:    3 visits or more in the last 90 days
 * - inactive: came before, but not in the last 30 days
 * - birthday: birthday this month
 * - points:   enough points to spend (`minPoints`)
 * - debt:     kridi to repay
 */
export async function campaignTargets(ctx: PosContext, audience: Audience, campaign: string, opts: { minPoints?: number } = {}): Promise<CampaignTarget[]> {
  const now = ctx.clock.now();
  const d90 = localDate(new Date(now.getTime() - 90 * 86400_000));
  const d30 = localDate(new Date(now.getTime() - 30 * 86400_000));
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const rows = await ctx.db.select<CampaignTarget & { recent: number; marketing_ok: number | null }>(
    `SELECT c.id AS customer_id, c.name, c.phone,
       (SELECT COUNT(*) FROM sale s WHERE s.customer_id = c.id AND s.kind = 'sale' AND s.status <> 'voided') AS visits,
       (SELECT COUNT(*) FROM sale s WHERE s.customer_id = c.id AND s.kind = 'sale' AND s.status <> 'voided' AND s.business_date >= ?) AS recent,
       (SELECT MAX(business_date) FROM sale s WHERE s.customer_id = c.id AND s.status <> 'voided') AS last_visit,
       COALESCE((SELECT SUM(points) FROM loyalty_ledger l WHERE l.customer_id = c.id), 0) AS points,
       COALESCE((SELECT SUM(amount) FROM customer_ledger l WHERE l.customer_id = c.id), 0) AS balance,
       p.birthday, p.marketing_ok,
       (SELECT COUNT(*) FROM campaign_send cs WHERE cs.customer_id = c.id AND cs.campaign = ?) AS sent
     FROM customer c LEFT JOIN customer_profile p ON p.customer_id = c.id
     WHERE c.deleted_at IS NULL AND length(c.phone) >= 9
     ORDER BY c.name`,
    [d90, campaign],
  );
  return rows.filter((r) => {
    if (audience !== "debt" && r.marketing_ok === 0) return false;
    switch (audience) {
      case "loyal": return r.recent >= 3;
      case "inactive": return r.visits > 0 && (r.last_visit ?? "") < d30;
      case "birthday": return !!r.birthday && r.birthday.slice(-5, -3) === month;
      case "points": return r.points >= (opts.minPoints ?? 1);
      case "debt": return r.balance > 0;
      default: return true;
    }
  }).map(({ recent: _r, marketing_ok: _m, ...t }) => t);
}

/** Fills {name}, {points}, {balance}, {shop} in a message. */
export function fillMessage(template: string, v: { name: string; points: number; balance: string; shop: string }): string {
  return template.replaceAll("{name}", v.name).replaceAll("{points}", String(v.points)).replaceAll("{balance}", v.balance).replaceAll("{shop}", v.shop);
}

export async function markSent(ctx: PosContext, actor: Actor, campaign: string, customerId: string): Promise<void> {
  await requirePermission(ctx.db, actor, PROMOTIONS_MANAGE);
  await ctx.db.execute("INSERT INTO campaign_send (id, campaign, customer_id, staff_id, sent_at) VALUES (?, ?, ?, ?, ?)", [newId(), campaign, customerId, actor.id, isoNow(ctx.clock)]);
}

/** Number of customers with a phone (for the empty state). */
export async function customersWithPhone(db: Db): Promise<number> {
  const r = await db.select<{ n: number }>("SELECT COUNT(*) AS n FROM customer WHERE deleted_at IS NULL AND length(phone) >= 9");
  return r[0]?.n ?? 0;
}
