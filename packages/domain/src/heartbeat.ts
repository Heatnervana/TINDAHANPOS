// Renderer activity → throttled session.touch heartbeats (research R-6): at most one per interval.
// The first activity is sent at once; activity inside the interval is sent once when it ends, so the
// service never sees activity more than one interval late. No activity means no heartbeat, which is
// what lets the service-side idle timer lock a frozen or unattended window.

export interface Heartbeat {
  /** Call on any user input. */
  activity(): void;
  /** Stops sending (signed out or locked). */
  stop(): void;
}

// The domain package has no DOM or Node types; both runtimes provide these timers. Time is measured
// with performance.now(), which a wall-clock change (time sync, daylight saving) does not move.
const timers = globalThis as unknown as {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  performance: { now(): number };
};
const now = () => timers.performance.now();

export function createHeartbeat(options: { intervalMs: number; send: () => void }): Heartbeat {
  let lastSent = Number.NEGATIVE_INFINITY;
  let pending: unknown = null;
  let stopped = false;

  const fire = () => {
    pending = null;
    if (stopped) return;
    lastSent = now();
    options.send();
  };

  return {
    activity() {
      if (stopped || pending) return;
      const wait = lastSent + options.intervalMs - now();
      if (wait <= 0) fire();
      else pending = timers.setTimeout(fire, wait);
    },
    stop() {
      stopped = true;
      if (pending) timers.clearTimeout(pending);
      pending = null;
    },
  };
}
