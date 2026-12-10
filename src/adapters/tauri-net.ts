import { invoke } from "@tauri-apps/api/core";

/** Several tills over the shop network. See src-tauri/src/net.rs. */
export type NetRole = "standalone" | "host" | "client";

export interface NetPeer { id: string; name: string; paired_at: number; last_seen: number | null }

export interface NetStatus {
  role: NetRole;
  port: number;
  host: string | null;
  device_id: string | null;
  sharing: boolean;
  error: string | null;
  addresses: string[];
  peers: NetPeer[];
  version: string;
}

function rethrow(e: unknown): never {
  if (e && typeof e === "object" && "message" in e) throw new Error(String((e as { message: unknown }).message));
  throw new Error(String(e));
}

export const DEFAULT_PORT = 47800;
export const netStatus = () => invoke<NetStatus>("net_status").catch(rethrow);
export const netShare = (on: boolean, port?: number) => invoke<void>("net_share", { on, port }).catch(rethrow);
export const netCode = () => invoke<string>("net_code").catch(rethrow);
export const netForget = (id: string) => invoke<void>("net_forget", { id }).catch(rethrow);
export const netJoin = (host: string, port: number, code: string, name: string) => invoke<void>("net_join", { host, port, code, name }).catch(rethrow);
export const netSetDevice = (id: string) => invoke<void>("net_set_device", { id }).catch(rethrow);
export const netLeave = () => invoke<void>("net_leave").catch(rethrow);

/** Name this till asked for when it joined; used once to create its row on the main till. */
export const TILL_NAME_KEY = "pos.tillName";
