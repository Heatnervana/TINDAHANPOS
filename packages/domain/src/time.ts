// Time helpers. Asia/Manila is UTC+08:00 all year (no daylight saving).

/** A clock the service can fake in tests: wall time plus a monotonic counter (research R-11). */
export interface Clock {
  /** Wall-clock milliseconds since the epoch (the PC clock; may jump). */
  nowMs(): number;
  /** Monotonic milliseconds; never jumps with clock changes. Only differences are meaningful. */
  monotonicMs(): number;
}

export const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;

/** ISO-8601 local timestamp in Asia/Manila, e.g. 2026-12-10T09:00:00.000+08:00. */
export function manilaBusinessTime(utcMs: number): string {
  return new Date(utcMs + MANILA_OFFSET_MS).toISOString().replace('Z', '+08:00');
}

/** Business date (YYYY-MM-DD) in Asia/Manila. */
export function manilaBusinessDate(utcMs: number): string {
  return manilaBusinessTime(utcMs).slice(0, 10);
}
