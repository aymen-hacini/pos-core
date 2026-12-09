export function newId(): string {
  return crypto.randomUUID();
}

/** Clock is injectable so tests can pin dates (receipt numbers, business days). */
export interface Clock {
  now(): Date;
}
export const systemClock: Clock = { now: () => new Date() };

export function isoNow(clock: Clock = systemClock): string {
  return clock.now().toISOString();
}

/** Local calendar date YYYY-MM-DD; the shop's business day. */
export function localDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export class PosError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = "PosError";
  }
}

export function assert(cond: unknown, code: string, message?: string, details?: Record<string, unknown>): asserts cond {
  if (!cond) throw new PosError(code, message, details);
}

export function assertInt(n: number, code = "invalid_amount"): void {
  if (!Number.isSafeInteger(n)) throw new PosError(code, `expected an integer, got ${n}`);
}
