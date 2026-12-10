import type { Clock } from './time.ts';

declare const performance: { now(): number; timeOrigin: number };

/** The real clock: Date.now() for wall time, performance.now() for monotonic time. */
export const systemClock: Clock = {
  nowMs: () => Date.now(),
  monotonicMs: () => performance.now(),
};
