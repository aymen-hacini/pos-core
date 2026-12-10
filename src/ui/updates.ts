import { isTauri } from "../adapters/tauri-db";

/**
 * Updates from GitHub Releases (signed: the app refuses a file not signed with the
 * project's key). Checking needs internet; a shop without it simply never sees one.
 * Installing restarts the app, so it is only offered, never forced mid-sale.
 */
export interface Available { version: string; notes: string; install(onProgress: (pct: number) => void): Promise<void> }

export async function checkForUpdate(): Promise<Available | null> {
  if (!isTauri()) return null;
  const { check } = await import("@tauri-apps/plugin-updater");
  const u = await check({ timeout: 15000 });
  if (!u) return null;
  return {
    version: u.version,
    notes: u.body ?? "",
    async install(onProgress) {
      let total = 0, done = 0;
      await u.downloadAndInstall((e) => {
        if (e.event === "Started") total = e.data.contentLength ?? 0;
        else if (e.event === "Progress") { done += e.data.chunkLength; if (total) onProgress(Math.min(100, Math.round((done / total) * 100))); }
        else if (e.event === "Finished") onProgress(100);
      });
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    },
  };
}
