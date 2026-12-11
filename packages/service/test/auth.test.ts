// T036: authentication, sessions and the user lifecycle through the trusted service, on a real
// SQLite file (AC-201, AC-203, AC-204, AC-205, AC-206, AC-207; research R-5, R-6).
import { describe, expect, it } from 'vitest';
import { verifySecret } from '../src/index.ts';
import {
  attach,
  OWNER_PASSWORD,
  PASSWORDS,
  PINS,
  realStore,
  type Fixture,
} from './store-fixture.ts';

const sessionOf = (res: { result?: unknown }) =>
  (res.result as { session: { token: string; userId: string; role: string } }).session;

const sessionRows = (fx: Fixture) =>
  fx.db
    .prepare('SELECT user_id, ended_utc, end_reason FROM session ORDER BY rowid')
    .all() as Array<{
    user_id: string;
    ended_utc: string | null;
    end_reason: string | null;
  }>;

/** Every row of every table, to prove a secret or token was never written anywhere. */
function allText(fx: Fixture): string {
  const tables = fx.db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as Array<{
    name: string;
  }>;
  return tables
    .map((t) => JSON.stringify(fx.db.prepare(`SELECT * FROM "${t.name}"`).all()))
    .join('\n');
}

/**
 * True when `secret` is stored as a value of its own. A plain substring check is flaky: four digits
 * turn up by chance inside random hashes, salts and ids (a review-fix run hit '2468' in one).
 */
function holds(text: string, secret: string): boolean {
  return new RegExp(`(?<![\\w+/=$-])${secret}(?![\\w+/=$-])`).test(text);
}

describe('sign-in (AC-204, R-5, R-6)', () => {
  it('signs in with the right secret and returns a session, the user and the permissions', () => {
    const fx = realStore();
    const ids = fx.staff();
    const res = fx.w('auth.signIn', { userId: ids.cashier, secret: PINS.cashier });
    expect(res).toMatchObject({
      status: 'ok',
      result: {
        session: { userId: ids.cashier, role: 'cashier', expiresIdleMinutes: 5 },
        user: {
          userId: ids.cashier,
          displayName: 'Cris Cashier',
          role: 'cashier',
          secretKind: 'pin',
        },
      },
    });
    const { token } = sessionOf(res);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/); // 256 random bits
    const permissions = (res.result as { permissions: string[] }).permissions;
    expect(permissions).toContain('secret.changeOwn');
    expect(permissions).not.toContain('user.manage');
    expect(fx.lastAudit()).toMatchObject({
      event: 'auth.signin',
      result: 'ok',
      actor_user_id: ids.cashier,
    });
    expect(sessionRows(fx).at(-1)).toMatchObject({ user_id: ids.cashier, ended_utc: null });
    // The token lives only in service memory: never in operation_result or anywhere else in the file.
    expect(allText(fx)).not.toContain(token);
  });

  it('a replayed sign-in does not hand out the token again', () => {
    const fx = realStore();
    const request = {
      opId: '019b0000-0000-7000-8000-000000000001',
      type: 'auth.signIn',
      v: 1,
      payload: { userId: fx.ownerId, secret: OWNER_PASSWORD },
    };
    expect(fx.send(request)).toMatchObject({ status: 'ok' });
    expect(fx.send(request)).toEqual({
      opId: request.opId,
      status: 'ok',
      result: { replayed: true },
    });
    expect(sessionRows(fx)).toHaveLength(1);
  });

  it('refuses a wrong secret, an unknown user and an inactive user the same way, and audits without the secret', () => {
    const fx = realStore();
    const ids = fx.staff();
    const owner = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    expect(fx.w('user.setActive', { userId: ids.cashier2, active: false }, owner)).toMatchObject({
      status: 'ok',
    });
    for (const [userId, secret] of [
      [ids.cashier, '9999'],
      ['019b0000-0000-7000-8000-00000000abcd', '1111'],
      [ids.cashier2, PINS.cashier2],
    ] as const) {
      expect(fx.w('auth.signIn', { userId, secret }, undefined, 2)).toMatchObject({
        status: 'rejected',
        error: { code: 'BAD_CREDENTIALS', retryable: false },
      });
    }
    expect(fx.audit().filter((a) => a.event === 'auth.signin_failed')).toHaveLength(3);
    expect(holds(allText(fx), '9999')).toBe(false);
    expect(
      fx.db.prepare('SELECT failed_count FROM app_user WHERE user_id = ?').get(ids.cashier),
    ).toEqual({
      failed_count: 1,
    });
  });

  it('delays further attempts after 5 wrong secrets in a row: 30 s, doubling, at most 5 min', () => {
    const fx = realStore();
    const ids = fx.staff();
    const attempt = (secret: string) => fx.w('auth.signIn', { userId: ids.cashier, secret });
    for (let i = 0; i < 5; i++) {
      expect(attempt('0000')).toMatchObject({ error: { code: 'BAD_CREDENTIALS' } });
    }
    // Even the right PIN waits: the delay is per account, and the attempt is not checked.
    expect(attempt(PINS.cashier)).toMatchObject({
      status: 'rejected',
      error: { code: 'LOCKED_OUT', retryable: true, details: { retryAfterSec: 30 } },
    });
    expect(fx.audit().filter((a) => a.event === 'auth.locked_out')).toHaveLength(1);
    fx.clock.advance(10_000);
    expect(attempt(PINS.cashier)).toMatchObject({
      error: { code: 'LOCKED_OUT', details: { retryAfterSec: 20 } },
    });

    const waits: number[] = [];
    for (let i = 0; i < 6; i++) {
      fx.clock.advance(400_000); // past any delay
      expect(attempt('0000')).toMatchObject({ error: { code: 'BAD_CREDENTIALS' } });
      const locked = attempt('0000');
      waits.push((locked.error?.details as { retryAfterSec: number }).retryAfterSec);
    }
    expect(waits).toEqual([60, 120, 240, 300, 300, 300]);

    fx.clock.advance(300_000);
    expect(attempt(PINS.cashier)).toMatchObject({ status: 'ok' });
    expect(
      fx.db
        .prepare('SELECT failed_count, locked_until_utc FROM app_user WHERE user_id = ?')
        .get(ids.cashier),
    ).toEqual({ failed_count: 0, locked_until_utc: null });
  });

  it('caps the wait at the delay it was given when the PC clock is set back (review T073 auth-1)', () => {
    const fx = realStore();
    const ids = fx.staff();
    const attempt = (secret: string) => fx.w('auth.signIn', { userId: ids.cashier, secret });
    for (let i = 0; i < 5; i++) attempt('0000'); // 30 s wait
    fx.clock.jumpWall(-24 * 3_600_000); // the owner corrects a clock that was a day fast
    expect(attempt(PINS.cashier)).toMatchObject({
      error: { code: 'LOCKED_OUT', details: { retryAfterSec: 30 } },
    });
    fx.clock.advance(30_000);
    expect(attempt(PINS.cashier)).toMatchObject({ status: 'ok' });
  });

  it('writes one audit entry per lockout, not one per refused try (review T073 recovery-2)', () => {
    const fx = realStore();
    const ids = fx.staff();
    const attempt = (secret: string) => fx.w('auth.signIn', { userId: ids.cashier, secret });
    for (let i = 0; i < 5; i++) attempt('0000');
    const waiting = () =>
      fx
        .audit()
        .filter(
          (a) => a.event === 'auth.signin_failed' && a.detail_json.includes('"reason":"waiting"'),
        ).length;
    const before = fx.audit().length;
    for (let i = 0; i < 50; i++)
      expect(attempt(PINS.cashier)).toMatchObject({ error: { code: 'LOCKED_OUT' } });
    expect(waiting()).toBe(1);
    expect(fx.audit().length - before).toBe(1);
    // The next lockout is recorded again.
    fx.clock.advance(30_000);
    attempt('0000');
    attempt(PINS.cashier);
    expect(waiting()).toBe(2);
  });

  it('keeps the delay across a service restart', () => {
    const fx = realStore();
    const ids = fx.staff();
    for (let i = 0; i < 5; i++)
      fx.w('auth.signIn', { userId: ids.manager, secret: 'wrong-password' });
    fx.crash();
    const again = attach(fx);
    again.clock.advance(5_000);
    expect(
      again.w('auth.signIn', { userId: ids.manager, secret: PASSWORDS.manager }),
    ).toMatchObject({
      error: { code: 'LOCKED_OUT', details: { retryAfterSec: 25 } },
    });
    again.clock.advance(25_000);
    expect(
      again.w('auth.signIn', { userId: ids.manager, secret: PASSWORDS.manager }),
    ).toMatchObject({
      status: 'ok',
    });
  });

  it('a session token works only from the window it was issued to', () => {
    const fx = realStore();
    const token = fx.signIn(fx.ownerId, OWNER_PASSWORD, 1);
    expect(fx.w('settings.update', { idleLockMinutes: 6 }, token, 2)).toMatchObject({
      status: 'rejected',
      error: { code: 'NOT_SIGNED_IN', retryable: true },
    });
    expect(fx.w('settings.update', { idleLockMinutes: 6 }, undefined, 1)).toMatchObject({
      error: { code: 'NOT_SIGNED_IN' },
    });
    expect(fx.w('settings.update', { idleLockMinutes: 6 }, token, 1)).toMatchObject({
      status: 'ok',
    });
  });
});

describe('lock, unlock and switch user (AC-203)', () => {
  it('a locked session refuses work until its user unlocks with their secret', () => {
    const fx = realStore();
    const ids = fx.staff();
    const token = fx.signIn(ids.manager, PASSWORDS.manager);
    expect(fx.w('auth.lock', {}, token)).toMatchObject({ status: 'ok' });
    expect(fx.lastAudit()).toMatchObject({ event: 'session.locked', actor_user_id: ids.manager });
    expect(fx.w('settings.update', { idleLockMinutes: 7 }, token)).toMatchObject({
      error: { code: 'SESSION_LOCKED', retryable: true },
    });
    // The lock screen still lists the users.
    expect(fx.r('auth.listUsers', {}, token)).toMatchObject({ status: 'ok' });
    expect(
      fx.w('auth.unlock', { userId: ids.manager, secret: 'not-the-password' }, token),
    ).toMatchObject({
      error: { code: 'BAD_CREDENTIALS' },
    });
    const unlocked = fx.w('auth.unlock', { userId: ids.manager, secret: PASSWORDS.manager }, token);
    expect(unlocked).toMatchObject({
      status: 'ok',
      result: { session: { token, userId: ids.manager } },
    });
    expect(fx.lastAudit()).toMatchObject({ event: 'session.unlocked', actor_user_id: ids.manager });
    expect(fx.w('settings.update', { idleLockMinutes: 7 }, token)).toMatchObject({ status: 'ok' });
  });

  it('another user unlocking ends the locked session and starts their own (switch user)', () => {
    const fx = realStore();
    const ids = fx.staff();
    const cashierToken = fx.signIn(ids.cashier, PINS.cashier);
    fx.w('auth.lock', {}, cashierToken);
    const res = fx.w(
      'auth.unlock',
      { userId: ids.manager, secret: PASSWORDS.manager },
      cashierToken,
    );
    expect(res).toMatchObject({
      status: 'ok',
      result: { session: { userId: ids.manager, role: 'manager' } },
    });
    const managerToken = sessionOf(res).token;
    expect(managerToken).not.toBe(cashierToken);
    expect(fx.w('auth.lock', {}, cashierToken)).toMatchObject({
      error: { code: 'SESSION_ENDED', details: { reason: 'switch' } },
    });
    expect(fx.w('settings.update', { idleLockMinutes: 9 }, managerToken)).toMatchObject({
      status: 'ok',
    });
    expect(
      sessionRows(fx)
        .filter((s) => s.user_id === ids.cashier)
        .at(-1),
    ).toMatchObject({
      end_reason: 'switch',
    });
  });

  it('signing in on a window that already has a session ends that session', () => {
    const fx = realStore();
    const ids = fx.staff();
    const first = fx.signIn(ids.cashier, PINS.cashier);
    fx.signIn(ids.cashier2, PINS.cashier2);
    expect(fx.w('auth.lock', {}, first)).toMatchObject({ error: { code: 'SESSION_ENDED' } });
    expect(sessionRows(fx).filter((s) => s.ended_utc === null)).toHaveLength(1);
  });

  it('sign-out ends the session', () => {
    const fx = realStore();
    const token = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    expect(fx.w('auth.signOut', {}, token)).toMatchObject({ status: 'ok' });
    expect(fx.lastAudit()).toMatchObject({ event: 'auth.signout', actor_user_id: fx.ownerId });
    expect(fx.w('auth.lock', {}, token)).toMatchObject({
      error: { code: 'SESSION_ENDED', details: { reason: 'signout' } },
    });
  });
});

describe('users (AC-201, AC-205, AC-206)', () => {
  it('the owner creates a cashier, who then appears on the sign-in list; the audit records who and which role', () => {
    const fx = realStore();
    const owner = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    const res = fx.w(
      'user.create',
      { displayName: 'Nena Cashier', username: 'nena', role: 'cashier', secret: '123456' },
      owner,
    );
    expect(res).toMatchObject({ status: 'ok' });
    const userId = (res.result as { userId: string }).userId;
    expect(fx.r('auth.listUsers').result).toContainEqual({
      userId,
      displayName: 'Nena Cashier',
      role: 'cashier',
      secretKind: 'pin',
    });
    const entry = fx.lastAudit();
    expect(entry).toMatchObject({
      event: 'user.created',
      actor_user_id: fx.ownerId,
      target: `user:${userId}`,
    });
    expect(JSON.parse(entry?.detail_json ?? '{}')).toEqual({
      after: { displayName: 'Nena Cashier', username: 'nena', role: 'cashier' },
    });
    const { secret_hash: hash } = fx.db
      .prepare('SELECT secret_hash FROM app_user WHERE user_id = ?')
      .get(userId) as { secret_hash: string };
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(verifySecret('123456', hash)).toBe(true);
    expect(holds(allText(fx), '123456')).toBe(false);
  });

  it('refuses a taken username and a role change between PIN and password accounts', () => {
    const fx = realStore();
    const ids = fx.staff();
    const owner = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    expect(
      fx.w(
        'user.create',
        { displayName: 'Copy', username: 'cashier1', role: 'cashier', secret: '4444' },
        owner,
      ),
    ).toMatchObject({ error: { code: 'USERNAME_TAKEN' } });
    expect(fx.w('user.update', { userId: ids.cashier, role: 'manager' }, owner)).toMatchObject({
      error: { code: 'VALIDATION' },
    });
    expect(
      fx.w('user.update', { userId: ids.manager, role: 'owner', displayName: 'Mara Owner' }, owner),
    ).toMatchObject({ status: 'ok' });
    expect(JSON.parse(fx.lastAudit()?.detail_json ?? '{}')).toEqual({
      before: { displayName: 'Mara Manager', role: 'manager' },
      after: { displayName: 'Mara Owner', role: 'owner' },
    });
  });

  it('deactivating a user ends their session; their past audit entries stay theirs', () => {
    const fx = realStore();
    const ids = fx.staff();
    const cashier = fx.signIn(ids.cashier, PINS.cashier, 2);
    fx.w('auth.lock', {}, cashier, 2);
    const owner = fx.signIn(fx.ownerId, OWNER_PASSWORD, 1);
    expect(fx.w('user.setActive', { userId: ids.cashier, active: false }, owner)).toMatchObject({
      status: 'ok',
    });
    expect(fx.lastAudit()).toMatchObject({
      event: 'user.deactivated',
      actor_user_id: fx.ownerId,
      target: `user:${ids.cashier}`,
    });
    expect(
      fx.w('auth.unlock', { userId: ids.cashier, secret: PINS.cashier }, cashier, 2),
    ).toMatchObject({
      error: { code: 'SESSION_ENDED', details: { reason: 'deactivated' } },
    });
    expect(fx.events).toContainEqual({
      webContentsId: 2,
      event: { type: 'session.ended', data: { reason: 'deactivated' } },
    });
    expect(
      fx
        .audit()
        .filter((a) => a.actor_user_id === ids.cashier)
        .map((a) => a.event),
    ).toEqual(expect.arrayContaining(['auth.signin', 'session.locked']));
    expect(fx.r('auth.listUsers').result).not.toContainEqual(
      expect.objectContaining({ userId: ids.cashier }),
    );
    expect(fx.w('user.setActive', { userId: ids.cashier, active: true }, owner)).toMatchObject({
      status: 'ok',
    });
    expect(fx.lastAudit()).toMatchObject({ event: 'user.activated' });
  });

  it("resetting a PIN ends that user's session and clears their delay; a manager resets only cashier PINs", () => {
    const fx = realStore();
    const ids = fx.staff();
    for (let i = 0; i < 5; i++)
      fx.w('auth.signIn', { userId: ids.cashier2, secret: '0000' }, undefined, 3);
    const cashier = fx.signIn(ids.cashier, PINS.cashier, 2);
    const manager = fx.signIn(ids.manager, PASSWORDS.manager, 1);
    expect(
      fx.w('user.resetSecret', { userId: ids.cashier, newSecret: '8080' }, manager),
    ).toMatchObject({
      status: 'ok',
    });
    expect(fx.lastAudit()).toMatchObject({
      event: 'user.secret_reset',
      actor_user_id: ids.manager,
      target: `user:${ids.cashier}`,
    });
    expect(fx.w('auth.lock', {}, cashier, 2)).toMatchObject({
      error: { code: 'SESSION_ENDED', details: { reason: 'secret_reset' } },
    });
    expect(
      fx.w('auth.signIn', { userId: ids.cashier, secret: '8080' }, undefined, 2),
    ).toMatchObject({
      status: 'ok',
    });
    expect(
      fx.w('user.resetSecret', { userId: ids.cashier2, newSecret: '7070' }, manager),
    ).toMatchObject({
      status: 'ok',
    });
    expect(
      fx.w('auth.signIn', { userId: ids.cashier2, secret: '7070' }, undefined, 3),
    ).toMatchObject({
      status: 'ok',
    });
    expect(
      fx.w('user.resetSecret', { userId: fx.ownerId, newSecret: 'owner-reset-1' }, manager),
    ).toMatchObject({ error: { code: 'PERMISSION_DENIED' } });
    // The new secret follows the target's policy.
    expect(
      fx.w('user.resetSecret', { userId: ids.cashier, newSecret: 'letters1' }, manager),
    ).toMatchObject({
      error: { code: 'VALIDATION' },
    });
  });

  it('user.list shows the owner every user, inactive ones too; other roles are refused', () => {
    const fx = realStore();
    const ids = fx.staff();
    const owner = fx.signIn(fx.ownerId, OWNER_PASSWORD, 1);
    fx.w('user.setActive', { userId: ids.cashier2, active: false }, owner, 1);
    const list = fx.r('user.list', {}, owner, 1).result as Array<{
      userId: string;
      active: boolean;
    }>;
    expect(list).toHaveLength(5);
    expect(list.at(-1)).toMatchObject({
      userId: ids.cashier2,
      username: 'cashier2',
      active: false,
    });
    const manager = fx.signIn(ids.manager, PASSWORDS.manager, 2);
    expect(fx.r('user.list', {}, manager, 2)).toMatchObject({
      error: { code: 'PERMISSION_DENIED' },
    });
    expect(fx.lastAudit()).toMatchObject({
      event: 'permission.denied',
      actor_user_id: ids.manager,
    });
  });

  it('refuses to deactivate or demote the last active owner, with an explanation', () => {
    const fx = realStore();
    const ids = fx.staff();
    const owner = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    const before = fx.snapshot();
    for (const res of [
      fx.w('user.setActive', { userId: fx.ownerId, active: false }, owner),
      fx.w('user.update', { userId: fx.ownerId, role: 'manager' }, owner),
    ]) {
      expect(res).toMatchObject({ status: 'rejected', error: { code: 'LAST_OWNER' } });
      expect(res.error?.message).toMatch(/at least one active owner/i);
    }
    expect(fx.snapshot()).toBe(before);
    // With a second owner, the first one can step down.
    expect(fx.w('user.update', { userId: ids.manager, role: 'owner' }, owner)).toMatchObject({
      status: 'ok',
    });
    expect(fx.w('user.update', { userId: fx.ownerId, role: 'manager' }, owner)).toMatchObject({
      status: 'ok',
    });
  });
});

describe('own secret', () => {
  it('changes the own PIN or password after checking the current one; the policy follows the role', () => {
    const fx = realStore();
    const ids = fx.staff();
    const cashier = fx.signIn(ids.cashier, PINS.cashier);
    expect(fx.w('auth.changeOwnSecret', { current: '0000', next: '2468' }, cashier)).toMatchObject({
      error: { code: 'BAD_CREDENTIALS' },
    });
    expect(
      fx.w('auth.changeOwnSecret', { current: PINS.cashier, next: 'long-password' }, cashier),
    ).toMatchObject({ error: { code: 'VALIDATION' } });
    expect(
      fx.w('auth.changeOwnSecret', { current: PINS.cashier, next: '2468' }, cashier),
    ).toMatchObject({
      status: 'ok',
    });
    expect(fx.lastAudit()).toMatchObject({
      event: 'user.secret_changed',
      actor_user_id: ids.cashier,
      target: `user:${ids.cashier}`,
    });
    expect(
      fx.w('auth.signIn', { userId: ids.cashier, secret: PINS.cashier }, undefined, 2),
    ).toMatchObject({
      error: { code: 'BAD_CREDENTIALS' },
    });
    expect(
      fx.w('auth.signIn', { userId: ids.cashier, secret: '2468' }, undefined, 2),
    ).toMatchObject({
      status: 'ok',
    });

    const manager = fx.signIn(ids.manager, PASSWORDS.manager, 3);
    for (const next of ['manager1', 'short']) {
      expect(
        fx.w('auth.changeOwnSecret', { current: PASSWORDS.manager, next }, manager, 3),
      ).toMatchObject({ error: { code: 'VALIDATION' } });
    }
    expect(holds(allText(fx), '2468') || holds(allText(fx), 'long-password')).toBe(false);
  });
});

describe('service restart (AC-207)', () => {
  it('ends every open session, audits the restart and keeps committed data', () => {
    const fx = realStore();
    const ids = fx.staff();
    const owner = fx.signIn(fx.ownerId, OWNER_PASSWORD, 1);
    fx.signIn(ids.cashier, PINS.cashier, 2);
    fx.crash();

    const again = attach(fx);
    expect(again.runtime.sessionsEndedAtStart).toBe(2);
    expect(sessionRows(again).filter((s) => s.ended_utc === null)).toEqual([]);
    expect(sessionRows(again).filter((s) => s.end_reason === 'restart')).toHaveLength(2);
    expect(again.audit().filter((a) => a.event === 'service.restarted')).toHaveLength(1);
    expect(again.w('settings.update', { idleLockMinutes: 6 }, owner, 1)).toMatchObject({
      status: 'rejected',
      error: { code: 'SESSION_ENDED', details: { reason: 'restart' } },
    });
    expect(again.r('auth.listUsers').result).toHaveLength(5); // nothing committed was lost
  });

  it('a graceful stop also ends the sessions, and the next start has nothing to report', () => {
    const fx = realStore();
    fx.signIn(fx.ownerId, OWNER_PASSWORD);
    fx.close();
    const again = attach(fx);
    expect(again.runtime.sessionsEndedAtStart).toBe(0);
    expect(sessionRows(again).filter((s) => s.ended_utc === null)).toEqual([]);
    expect(again.audit().filter((a) => a.event === 'service.restarted')).toEqual([]);
  });
});
