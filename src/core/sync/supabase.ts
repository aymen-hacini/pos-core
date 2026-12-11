/**
 * Talks to Supabase over plain HTTPS (Auth + the pos_* database functions),
 * so the app needs no extra library. The project URL and its public anon key
 * are not secrets; the shop owner's password is never stored, only the
 * refresh token Supabase hands back.
 */
import { PosError } from "../util";
import type { RowChange } from "./local";
import type { RemoteRow, SyncRemote } from "./engine";

export interface CloudServer {
  url: string;
  anonKey: string;
}

export interface CloudSession {
  accessToken: string;
  refreshToken: string;
  /** ms since epoch */
  expiresAt: number;
  email: string;
}

export interface CloudShop {
  id: string;
  name: string;
  business_type: string;
  expires_at: string | null;
  max_devices: number | null;
  devices: number;
}

export interface LicenceStatus {
  plan: string;
  expires_at: string;
  max_devices: number;
  devices: number;
}

type Fetch = typeof fetch;

/** Errors the database functions raise on purpose; anything else is shown as a network or server problem. */
const KNOWN = new Set(["not_signed_in", "shop_not_found", "licence_inactive", "device_not_registered", "too_many_devices"]);

export class SupabaseClient {
  constructor(
    private server: CloudServer,
    public session: CloudSession | null,
    private onSession: (s: CloudSession | null) => void | Promise<void> = () => {},
    private fetchFn: Fetch = (...a) => fetch(...a),
  ) {}

  private base(path: string) {
    return this.server.url.replace(/\/+$/, "") + path;
  }

  private async call(path: string, body: unknown, auth: boolean): Promise<unknown> {
    const headers: Record<string, string> = { apikey: this.server.anonKey, "Content-Type": "application/json" };
    if (auth) headers.Authorization = `Bearer ${await this.token()}`;
    let res: Response;
    try {
      res = await this.fetchFn(this.base(path), { method: "POST", headers, body: JSON.stringify(body) });
    } catch {
      throw new PosError("cloud_offline", "cannot reach the cloud");
    }
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) throw toError(res.status, data);
    return data;
  }

  async signIn(email: string, password: string): Promise<void> {
    const data = (await this.call("/auth/v1/token?grant_type=password", { email: email.trim(), password }, false)) as TokenReply;
    await this.keep(data, email.trim());
  }

  async signUp(email: string, password: string): Promise<"signed_in" | "confirm_email"> {
    const data = (await this.call("/auth/v1/signup", { email: email.trim(), password }, false)) as TokenReply & { id?: string };
    if (!data?.access_token) return "confirm_email";
    await this.keep(data, email.trim());
    return "signed_in";
  }

  async signOut(): Promise<void> {
    this.session = null;
    await this.onSession(null);
  }

  private async keep(t: TokenReply, email: string) {
    this.session = { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000, email };
    await this.onSession(this.session);
  }

  private async token(): Promise<string> {
    if (!this.session) throw new PosError("not_signed_in", "sign in to the cloud first");
    if (Date.now() < this.session.expiresAt - 60_000) return this.session.accessToken;
    const data = (await this.call("/auth/v1/token?grant_type=refresh_token", { refresh_token: this.session.refreshToken }, false).catch(async (e) => {
      if (e instanceof PosError && e.code === "invalid_credentials") {
        await this.signOut();
        throw new PosError("not_signed_in", "the cloud session ended; sign in again");
      }
      throw e;
    })) as TokenReply;
    await this.keep(data, this.session.email);
    return this.session.accessToken;
  }

  rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    return this.call(`/rest/v1/rpc/${fn}`, args, true) as Promise<T>;
  }

  myShops(): Promise<CloudShop[]> {
    return this.rpc("pos_my_shops", {});
  }

  registerShop(id: string, name: string, businessType: string): Promise<void> {
    return this.rpc("pos_register_shop", { p_shop: id, p_name: name, p_business_type: businessType });
  }

  registerDevice(shop: string, device: string, name: string, code: string | null): Promise<string> {
    return this.rpc("pos_register_device", { p_shop: shop, p_device: device, p_name: name, p_code: code ?? "" });
  }

  async licence(shop: string): Promise<LicenceStatus | null> {
    const rows = await this.rpc<LicenceStatus[]>("pos_licence_status", { p_shop: shop });
    return rows[0] ?? null;
  }

  remote(shop: string, device: string): SyncRemote {
    return {
      push: async (changes: RowChange[]) => {
        await this.rpc("pos_push", { p_shop: shop, p_device: device, p_rows: changes });
      },
      pull: async (after: number, limit: number) => {
        const rows = await this.rpc<(Omit<RemoteRow, "seq"> & { seq: number | string })[]>("pos_pull", {
          p_shop: shop, p_device: device, p_after: after, p_limit: limit,
        });
        return rows.map((r) => ({ ...r, seq: Number(r.seq) }));
      },
    };
  }
}

interface TokenReply {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function toError(status: number, data: unknown): PosError {
  const d = (data ?? {}) as Record<string, unknown>;
  const msg = String(d.message ?? d.msg ?? d.error_description ?? d.error ?? "");
  const code = String(d.error_code ?? d.code ?? "");
  if (KNOWN.has(msg)) return new PosError(msg, msg);
  if (code === "invalid_credentials" || code === "invalid_grant" || /invalid login|refresh token/i.test(msg)) return new PosError("invalid_credentials", msg);
  if (code === "email_not_confirmed" || /not confirmed/i.test(msg)) return new PosError("email_not_confirmed", msg);
  if (code === "user_already_exists" || /already registered/i.test(msg)) return new PosError("email_taken", msg);
  if (code === "weak_password" || /password should/i.test(msg)) return new PosError("weak_password", msg);
  return new PosError("cloud_error", `${status} ${msg}`.trim());
}
