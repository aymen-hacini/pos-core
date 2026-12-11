/**
 * Cloud sync as the app sees it: connect this shop, join a shop from another
 * PC, run a sync round, disconnect. Everything about the connection lives in
 * this till's own settings (app_setting "cloud"), which never sync.
 */
import type { PosContext } from "../context";
import { one } from "../db/types";
import { getSetting, setSetting } from "../shop";
import { assert, isoNow, newId } from "../util";
import { syncOnce, type SyncReport } from "./engine";
import { disableTracking, enableTracking, getSyncState, installSyncTriggers } from "./local";
import { SupabaseClient, type CloudServer, type CloudSession } from "./supabase";

export interface CloudSettings {
  /** Set when the installer was built without a project, or to point at another one. */
  server?: CloudServer | null;
  session?: CloudSession | null;
  shopId?: string | null;
  deviceId?: string | null;
  /** True once this till is linked and tracking changes. */
  linked?: boolean;
}

const KEY = "cloud";

export async function getCloudSettings(ctx: PosContext): Promise<CloudSettings> {
  return getSetting<CloudSettings>(ctx, KEY, {});
}

async function saveCloud(ctx: PosContext, patch: Partial<CloudSettings>): Promise<CloudSettings> {
  const next = { ...(await getCloudSettings(ctx)), ...patch };
  await setSetting(ctx, KEY, next);
  return next;
}

/** The project the installer was built for (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY), unless the owner set another. */
export function resolveServer(saved: CloudSettings, builtIn: Partial<CloudServer>): CloudServer | null {
  if (saved.server?.url && saved.server.anonKey) return saved.server;
  if (builtIn.url && builtIn.anonKey) return { url: builtIn.url, anonKey: builtIn.anonKey };
  return null;
}

export async function setCloudServer(ctx: PosContext, server: CloudServer | null): Promise<void> {
  if (server) {
    assert(/^https:\/\/[^\s/]+/.test(server.url.trim()), "invalid_url");
    assert(server.anonKey.trim().length > 20, "invalid_key");
    server = { url: server.url.trim(), anonKey: server.anonKey.trim() };
  }
  await saveCloud(ctx, { server });
}

export async function cloudClient(ctx: PosContext, server: CloudServer, fetchFn?: typeof fetch): Promise<SupabaseClient> {
  const saved = await getCloudSettings(ctx);
  return new SupabaseClient(server, saved.session ?? null, (s) => saveCloud(ctx, { session: s }).then(() => {}), fetchFn);
}

/** Puts the shop already on this till in the cloud and sends everything once. */
export async function connectThisShop(ctx: PosContext, client: SupabaseClient): Promise<SyncReport> {
  const shop = await one<{ id: string; name: string; business_type: string }>(ctx.db, "SELECT id, name, business_type FROM shop LIMIT 1");
  assert(shop, "no_shop");
  const device = await one<{ id: string; name: string; code: string }>(ctx.db, "SELECT id, name, code FROM device WHERE is_local = 1");
  assert(device, "no_local_device");
  await client.registerShop(shop.id, shop.name, shop.business_type);
  const code = await client.registerDevice(shop.id, device.id, device.name, device.code);
  if (code !== device.code) {
    // Another syncing till already uses this letter; new sale numbers take the one the cloud gave.
    await ctx.db.execute("UPDATE device SET code = ?, updated_at = ? WHERE id = ?", [code, isoNow(ctx.clock), device.id]);
  }
  await saveCloud(ctx, { shopId: shop.id, deviceId: device.id, linked: true });
  await installSyncTriggers(ctx.db);
  await enableTracking(ctx.db, true);
  return runSync(ctx, client);
}

/**
 * A fresh install takes a shop from the cloud: registers as a new till, pulls
 * every row, then adds its own device row (the letter the cloud handed out).
 */
export async function joinShop(ctx: PosContext, client: SupabaseClient, shopId: string, deviceName: string): Promise<SyncReport> {
  assert(!(await one(ctx.db, "SELECT id FROM shop LIMIT 1")), "already_set_up");
  const name = deviceName.trim().slice(0, 40) || "Caisse";
  // Keep the id across retries, so a failed first pull does not use up another seat.
  const saved = await getCloudSettings(ctx);
  const deviceId = saved.shopId === shopId && saved.deviceId ? saved.deviceId : newId();
  await saveCloud(ctx, { shopId, deviceId, linked: false });
  const code = await client.registerDevice(shopId, deviceId, name, null);
  await installSyncTriggers(ctx.db);
  await enableTracking(ctx.db, false);
  const report = await syncOnce(ctx.db, client.remote(shopId, deviceId), () => isoNow(ctx.clock));
  assert(await one(ctx.db, "SELECT id FROM shop WHERE id = ?", [shopId]), "shop_empty");
  const now = isoNow(ctx.clock);
  await ctx.db.execute(
    `INSERT INTO device (id, name, code, is_primary, is_local, created_at, updated_at) VALUES (?, ?, ?, 0, 1, ?, ?)
     ON CONFLICT (id) DO UPDATE SET is_local = 1, code = excluded.code`,
    [deviceId, name, code, now, now],
  );
  await saveCloud(ctx, { linked: true });
  await syncOnce(ctx.db, client.remote(shopId, deviceId), () => isoNow(ctx.clock));
  return report;
}

export async function runSync(ctx: PosContext, client: SupabaseClient): Promise<SyncReport> {
  const s = await getCloudSettings(ctx);
  assert(s.linked && s.shopId && s.deviceId, "not_linked");
  return syncOnce(ctx.db, client.remote(s.shopId, s.deviceId), () => isoNow(ctx.clock));
}

/** Stops syncing on this till. Its data stays; the cloud copy stays too. */
export async function disconnect(ctx: PosContext, client?: SupabaseClient): Promise<void> {
  await disableTracking(ctx.db);
  await saveCloud(ctx, { linked: false, shopId: null, deviceId: null, session: null });
  if (client) await client.signOut();
}

export async function cloudStatus(ctx: PosContext) {
  const [settings, state] = await Promise.all([getCloudSettings(ctx), getSyncState(ctx.db)]);
  return { settings, state };
}
