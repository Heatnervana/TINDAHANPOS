// T037: the idle lock runs in the service (a frozen renderer still locks), tested with a fake clock,
// and the renderer's heartbeat is throttled to at most one per 15 s (research R-6; AC-203, FR-023).
import { createHeartbeat } from '@tindahanpos/domain';
import { describe, expect, it, vi } from 'vitest';
import { OWNER_PASSWORD, PASSWORDS, PINS, realStore } from './store-fixture.ts';

const MIN = 60_000;

describe('idle lock in the service', () => {
  it('locks after the idle period (default 5 min), tells the window and audits it', () => {
    const fx = realStore();
    const token = fx.signIn(fx.ownerId, OWNER_PASSWORD, 4);
    const locks = () => fx.events.filter((e) => e.event.type === 'session.locked');
    fx.clock.advance(5 * MIN - 1);
    fx.runtime.tick();
    expect(locks()).toEqual([]);
    fx.clock.advance(1);
    fx.runtime.tick();
    expect(locks()).toEqual([
      { webContentsId: 4, event: { type: 'session.locked', data: { cause: 'idle' } } },
    ]);
    expect(fx.lastAudit()).toMatchObject({ event: 'session.locked', actor_user_id: fx.ownerId });
    expect(JSON.parse(fx.lastAudit()?.detail_json ?? '{}')).toEqual({ cause: 'idle' });
    expect(fx.w('settings.update', { idleLockMinutes: 6 }, token, 4)).toMatchObject({
      error: { code: 'SESSION_LOCKED' },
    });
    fx.runtime.tick(); // already locked: no second entry
    expect(fx.audit().filter((a) => a.event === 'session.locked')).toHaveLength(1);
  });

  it('a request after the idle period is refused even if the timer has not run yet', () => {
    const fx = realStore();
    const token = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    fx.clock.advance(5 * MIN);
    expect(fx.w('settings.update', { idleLockMinutes: 6 }, token)).toMatchObject({
      error: { code: 'SESSION_LOCKED' },
    });
  });

  it('session.touch and write commands count as activity', () => {
    const fx = realStore();
    const token = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    const locks = () => fx.events.filter((e) => e.event.type === 'session.locked');
    fx.clock.advance(4 * MIN);
    expect(fx.r('session.touch', {}, token)).toMatchObject({ status: 'ok' });
    fx.clock.advance(4 * MIN);
    fx.runtime.tick();
    expect(fx.w('settings.update', { idleLockMinutes: 5 }, token)).toMatchObject({ status: 'ok' });
    fx.clock.advance(5 * MIN - 1_000);
    fx.runtime.tick();
    expect(locks()).toEqual([]);
    fx.clock.advance(1_000);
    fx.runtime.tick();
    expect(locks()).toHaveLength(1);
  });

  it('a touch on a locked session does not unlock it; a touch with no session is harmless', () => {
    const fx = realStore();
    const token = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    fx.w('auth.lock', {}, token);
    expect(fx.r('session.touch', {}, token)).toMatchObject({ status: 'ok' });
    expect(fx.w('settings.update', { idleLockMinutes: 6 }, token)).toMatchObject({
      error: { code: 'SESSION_LOCKED' },
    });
    expect(fx.r('session.touch', {})).toMatchObject({ status: 'ok' });
  });

  it('a new idle period applies to sessions that are already open', () => {
    const fx = realStore();
    const ids = fx.staff();
    const owner = fx.signIn(fx.ownerId, OWNER_PASSWORD, 1);
    fx.signIn(ids.manager, PASSWORDS.manager, 2);
    expect(fx.w('settings.update', { idleLockMinutes: 1 }, owner, 1)).toMatchObject({
      status: 'ok',
    });
    fx.clock.advance(MIN);
    fx.runtime.tick();
    expect(
      fx.events
        .filter((e) => e.event.type === 'session.locked')
        .map((e) => e.webContentsId)
        .sort(),
    ).toEqual([1, 2]);
    expect(
      fx.w('auth.signIn', { userId: ids.cashier, secret: PINS.cashier }, undefined, 3),
    ).toMatchObject({
      result: { session: { expiresIdleMinutes: 1 } },
    });
  });
});

/** The heartbeat measures time with performance.now(), so the fake clock must move it too. */
const FAKE = ['setTimeout', 'clearTimeout', 'Date', 'performance'] as const;

describe('renderer heartbeat (R-6)', () => {
  it('a wall-clock change does not delay the next beat (review 6)', () => {
    vi.useFakeTimers({ toFake: [...FAKE] });
    try {
      let sent = 0;
      const beat = createHeartbeat({ intervalMs: 15_000, send: () => (sent += 1) });
      beat.activity();
      vi.setSystemTime(Date.now() - 20 * 60_000); // Windows sets the clock back 20 minutes
      vi.advanceTimersByTime(15_000);
      beat.activity();
      expect(sent).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends at most one session.touch per 15 s, and the last activity is never lost', () => {
    vi.useFakeTimers({ toFake: [...FAKE] });
    try {
      const sent: number[] = [];
      const beat = createHeartbeat({ intervalMs: 15_000, send: () => sent.push(Date.now()) });
      const t0 = Date.now();
      beat.activity(); // the first activity goes out at once
      for (let i = 0; i < 100; i++) {
        vi.advanceTimersByTime(100);
        beat.activity();
      }
      expect(sent).toEqual([t0]);
      vi.advanceTimersByTime(5_000);
      expect(sent).toEqual([t0, t0 + 15_000]); // one trailing beat for the activity in between
      vi.advanceTimersByTime(60_000);
      expect(sent).toHaveLength(2); // no activity, no beat
      beat.activity();
      expect(sent).toHaveLength(3);
      beat.stop();
      beat.activity();
      vi.advanceTimersByTime(60_000);
      expect(sent).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
