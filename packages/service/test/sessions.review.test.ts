// Phase 4 code review fixes (evidence/us2-accounts.md § Review): idle lock when the audit write fails,
// replay of a committed write after the session is gone, op.status for the original actor only,
// training opened from Settings, and sessions of closed windows.
import { newUuidV7 } from '@tindahanpos/contracts';
import { describe, expect, it } from 'vitest';
import { attach, OWNER_PASSWORD, PINS, realStore } from './store-fixture.ts';

const MIN = 60_000;

const cashier = {
  displayName: 'Rina Cashier',
  username: 'rina',
  role: 'cashier',
  secret: '4321',
};

describe('idle lock when its audit entry cannot be written (review 1)', () => {
  const failAudit = (fx: ReturnType<typeof realStore>) =>
    fx.db.exec(
      "CREATE TEMP TRIGGER fail_audit BEFORE INSERT ON audit_entry BEGIN SELECT RAISE(ABORT, 'disk full'); END",
    );

  it('the timer still locks every idle session, reports the failure and never throws', () => {
    const fx = realStore();
    const ids = fx.staff();
    const owner = fx.signIn(fx.ownerId, OWNER_PASSWORD, 1);
    const cash = fx.signIn(ids.cashier, PINS.cashier, 2);
    failAudit(fx);
    fx.clock.advance(5 * MIN);
    expect(() => fx.runtime.tick()).not.toThrow();
    expect(fx.internalErrors.length).toBeGreaterThan(0);
    for (const [token, wc] of [
      [owner, 1],
      [cash, 2],
    ] as const) {
      expect(fx.r('settings.get', {}, token, wc)).toMatchObject({
        error: { code: 'SESSION_LOCKED' },
      });
    }
    expect(
      fx.events.filter((e) => e.event.type === 'session.locked').map((e) => e.webContentsId),
    ).toEqual([1, 2]);
  });

  it('a request that finds the session idle gets SESSION_LOCKED, and status queries still answer', () => {
    const fx = realStore();
    const token = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    failAudit(fx);
    fx.clock.advance(5 * MIN);
    expect(fx.r('app.status', {}, token)).toMatchObject({ status: 'ok' });
    expect(fx.r('settings.get', {}, token)).toMatchObject({ error: { code: 'SESSION_LOCKED' } });
    expect(fx.internalErrors).toHaveLength(1);
  });
});

describe('a committed write retried after its session is gone (review 2)', () => {
  it('gets the stored result from a restarted service, without a session', () => {
    const fx = realStore();
    const token = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    const request = { opId: newUuidV7(), type: 'user.create', v: 1, payload: cashier };
    const first = fx.send({ ...request, session: token });
    expect(first).toMatchObject({ status: 'ok' });
    fx.crash();

    const again = attach({ root: fx.root, storeId: fx.storeId, clock: fx.clock });
    expect(again.send({ ...request, session: token })).toEqual(first);
    expect(again.send(request)).toEqual(first);
    // Only the identical request is answered without a session; anything else meets the gate.
    expect(again.send({ ...request, payload: { ...cashier, username: 'rina2' } })).toMatchObject({
      error: { code: 'NOT_SIGNED_IN' },
    });
    expect(again.send({ ...request, opId: newUuidV7(), session: token })).toMatchObject({
      error: { code: 'SESSION_ENDED', details: { reason: 'restart' } },
    });
    expect(
      again.db.prepare("SELECT count(*) AS n FROM app_user WHERE username = 'rina'").get(),
    ).toEqual({ n: 1 });
  });

  it('a locked session gets the stored result too, and a new request is still refused', () => {
    const fx = realStore();
    const token = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    const request = {
      opId: newUuidV7(),
      type: 'user.create',
      v: 1,
      payload: cashier,
      session: token,
    };
    const first = fx.send(request);
    fx.w('auth.lock', {}, token);
    expect(fx.send(request)).toEqual(first);
    expect(fx.send({ ...request, opId: newUuidV7() })).toMatchObject({
      error: { code: 'SESSION_LOCKED' },
    });
  });
});

describe('op.status answers only the actor who sent the command (review 4)', () => {
  it('needs a session, and tells other users nothing', () => {
    const fx = realStore();
    const ids = fx.staff();
    const owner = fx.signIn(fx.ownerId, OWNER_PASSWORD, 1);
    const opId = newUuidV7();
    const done = fx.send({ opId, type: 'user.create', v: 1, payload: cashier, session: owner });
    expect(fx.r('op.status', { opId })).toMatchObject({ error: { code: 'NOT_SIGNED_IN' } });
    const other = fx.signIn(ids.manager, 'manager-pass-1', 2);
    expect(fx.r('op.status', { opId }, other, 2)).toEqual({
      status: 'ok',
      result: { known: false },
    });
    fx.w('auth.lock', {}, owner, 1);
    expect(fx.r('op.status', { opId }, owner, 1)).toEqual({
      status: 'ok',
      result: { known: true, response: done },
    });
    expect(
      fx.db.prepare('SELECT actor_user_id FROM operation_result WHERE op_id = ?').get(opId),
    ).toEqual({ actor_user_id: fx.ownerId });
  });
});

describe('opening training from Settings (review 5)', () => {
  it('ends the real-store session as a switch, audited in the real store', () => {
    const fx = realStore();
    const token = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    expect(fx.w('setup.openTraining', {}, token)).toMatchObject({ status: 'ok' });
    expect(
      fx.db
        .prepare('SELECT end_reason FROM session WHERE user_id = ? AND ended_utc IS NOT NULL')
        .all(fx.ownerId),
    ).toEqual([{ end_reason: 'switch' }]);
    const ended = fx.audit().filter((e) => e.event === 'session.ended');
    expect(ended).toHaveLength(1);
    expect(JSON.parse(ended[0]?.detail_json ?? '{}')).toEqual({ reason: 'switch' });
    expect(fx.r('settings.get', {}, token)).toMatchObject({
      error: { code: 'SESSION_ENDED', details: { reason: 'switch' } },
    });
  });
});

describe('a window that closes (review 8)', () => {
  it('ends its sessions at once and leaves nothing for the idle timer', () => {
    const fx = realStore();
    const token = fx.signIn(fx.ownerId, OWNER_PASSWORD, 7);
    fx.runtime.windowClosed(7);
    expect(fx.db.prepare('SELECT end_reason FROM session').all()).toEqual([
      { end_reason: 'signout' },
    ]);
    const last = fx.lastAudit();
    expect(last).toMatchObject({ event: 'session.ended', actor_user_id: fx.ownerId });
    expect(JSON.parse(last?.detail_json ?? '{}')).toEqual({
      reason: 'signout',
      cause: 'windowClosed',
    });
    const before = fx.audit().length;
    fx.clock.advance(10 * MIN);
    fx.runtime.tick();
    expect(fx.audit()).toHaveLength(before);
    expect(fx.r('settings.get', {}, token, 7)).toMatchObject({ error: { code: 'SESSION_ENDED' } });
    fx.runtime.windowClosed(7); // nothing left: no error, no entry
    expect(fx.audit()).toHaveLength(before);
  });
});
