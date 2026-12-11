// T053 / US3: manager override (AC-301–AC-303; data-model.md override_approval). A cashier asks; a
// manager or owner approves on the same screen with their own secret and a reason; exactly one
// matching action runs under the cashier's session, recorded with both people and the reason.
import { newUuidV7 } from '@tindahanpos/contracts';
import { describe, expect, it } from 'vitest';
import { approvalHash } from '../src/index.ts';
import { OWNER_PASSWORD, PASSWORDS, PINS, realStore } from './store-fixture.ts';

const IDLE = 'setting:idle_lock_minutes';

function setup() {
  const fx = realStore();
  const ids = fx.staff();
  const cashier = fx.signIn(ids.cashier, PINS.cashier);
  const ask = (
    payload: Record<string, unknown>,
    approver: { userId: string; secret: string } = {
      userId: ids.manager,
      secret: PASSWORDS.manager,
    },
    token = cashier,
    extra: Record<string, unknown> = {},
  ) =>
    fx.w(
      'override.request',
      {
        operation: 'settings.update',
        target: IDLE,
        requestHash: approvalHash('settings.update', payload),
        approver,
        reason: 'Customer queue, shorter lock',
        ...extra,
      },
      token,
    );
  const approvalIdOf = (res: { result?: unknown }) =>
    (res.result as { approvalId: string }).approvalId;
  const approvals = () =>
    fx.db.prepare('SELECT * FROM override_approval').all() as Array<Record<string, unknown>>;
  const entries = (event: string) =>
    fx.db
      .prepare(
        'SELECT actor_user_id, approver_user_id, target, reason, result, detail_json FROM audit_entry WHERE event = ? ORDER BY seq',
      )
      .all(event) as Array<Record<string, string | null>>;
  return { fx, ids, cashier, ask, approvalIdOf, approvals, entries };
}

describe('approve (AC-301)', () => {
  it('runs exactly the approved action as the cashier, recorded with both people and the reason', () => {
    const { fx, ids, cashier, ask, approvalIdOf, entries } = setup();
    const res = ask({ idleLockMinutes: 7 });
    expect(res).toMatchObject({ status: 'ok' });
    const { approvalId, expiresUtc } = res.result as { approvalId: string; expiresUtc: string };
    expect(Date.parse(expiresUtc) - fx.clock.nowMs()).toBe(60_000);

    const used = fx.w('settings.update', { idleLockMinutes: 7, approvalId }, cashier);
    expect(used).toMatchObject({ status: 'ok' });
    expect(fx.db.prepare('SELECT idle_lock_minutes AS m FROM store_meta').get()).toEqual({ m: 7 });

    expect(entries('override.approved')).toEqual([
      expect.objectContaining({
        actor_user_id: ids.cashier,
        approver_user_id: ids.manager,
        target: IDLE,
        reason: 'Customer queue, shorter lock',
        result: 'ok',
      }),
    ]);
    expect(entries('override.used')).toEqual([
      expect.objectContaining({ actor_user_id: ids.cashier, approver_user_id: ids.manager }),
    ]);
    expect(entries('settings.changed').at(-1)).toMatchObject({
      actor_user_id: ids.cashier,
      approver_user_id: ids.manager,
      reason: 'Customer queue, shorter lock',
      target: 'idleLock',
    });

    // The manager was never signed in, and the next action is the cashier's own again.
    expect(
      fx.db
        .prepare('SELECT count(*) AS n FROM session WHERE user_id = ? AND ended_utc IS NULL')
        .get(ids.manager),
    ).toEqual({ n: 0 });
    expect(fx.w('settings.update', { idleLockMinutes: 9 }, cashier)).toMatchObject({
      error: { code: 'PERMISSION_DENIED' },
    });
    expect(approvalIdOf(res)).toBe(approvalId);
  });

  it('the owner may approve too; a retried use with the same opId returns the stored answer', () => {
    const { fx, ids, cashier, ask, approvalIdOf } = setup();
    const approvalId = approvalIdOf(
      ask({ idleLockMinutes: 6 }, { userId: ids.owner, secret: OWNER_PASSWORD }),
    );
    const request = {
      opId: newUuidV7(),
      type: 'settings.update',
      v: 1,
      payload: { idleLockMinutes: 6, approvalId },
      session: cashier,
    };
    const first = fx.send(request);
    expect(first).toMatchObject({ status: 'ok' });
    expect(fx.send(request)).toEqual(first);
  });
});

describe('deny and cancel (AC-302)', () => {
  it('a wrong secret is refused and audited; nothing is approved', () => {
    const { ids, ask, approvals, entries } = setup();
    expect(
      ask({ idleLockMinutes: 7 }, { userId: ids.manager, secret: 'not-the-password' }),
    ).toMatchObject({
      error: { code: 'BAD_CREDENTIALS' },
    });
    expect(approvals()).toEqual([]);
    expect(entries('override.denied')).toEqual([
      expect.objectContaining({ actor_user_id: ids.cashier, target: IDLE, result: 'denied' }),
    ]);
    expect(JSON.parse(entries('override.denied')[0]?.['detail_json'] ?? '{}')).toMatchObject({
      operation: 'settings.update',
      why: 'BAD_CREDENTIALS',
    });
  });

  it('a cashier cannot approve; nor can an inactive manager', () => {
    const { fx, ids, ask, approvals, entries } = setup();
    expect(
      ask({ idleLockMinutes: 7 }, { userId: ids.cashier2, secret: PINS.cashier2 }),
    ).toMatchObject({
      error: { code: 'APPROVER_NOT_PERMITTED' },
    });
    const owner = fx.signIn(ids.owner, OWNER_PASSWORD, 99);
    fx.w('user.setActive', { userId: ids.manager2, active: false }, owner, 99);
    expect(
      ask({ idleLockMinutes: 7 }, { userId: ids.manager2, secret: PASSWORDS.manager2 }),
    ).toMatchObject({
      error: { code: 'BAD_CREDENTIALS' },
    });
    expect(approvals()).toEqual([]);
    expect(entries('override.denied')).toHaveLength(2);
  });

  it('nobody approves their own request', () => {
    const { fx, ids, ask, approvals } = setup();
    const manager = fx.signIn(ids.manager, PASSWORDS.manager, 2);
    expect(
      fx.w(
        'override.request',
        {
          operation: 'settings.update',
          target: IDLE,
          requestHash: approvalHash('settings.update', { idleLockMinutes: 7 }),
          approver: { userId: ids.manager, secret: PASSWORDS.manager },
          reason: 'Approving myself',
        },
        manager,
        2,
      ),
    ).toMatchObject({ error: { code: 'SELF_APPROVAL' } });
    expect(approvals()).toEqual([]);
    expect(ask).toBeDefined();
  });

  it('wrong approver secrets count toward the approver’s wait, like sign-in', () => {
    const { ids, ask } = setup();
    for (let i = 0; i < 4; i++) {
      expect(
        ask({ idleLockMinutes: 7 }, { userId: ids.manager, secret: 'wrong-pass-x' }),
      ).toMatchObject({
        error: { code: 'BAD_CREDENTIALS' },
      });
    }
    ask({ idleLockMinutes: 7 }, { userId: ids.manager, secret: 'wrong-pass-x' });
    expect(ask({ idleLockMinutes: 7 })).toMatchObject({ error: { code: 'LOCKED_OUT' } });
  });

  it('a cancelled prompt is audited and nothing runs', () => {
    const { fx, ids, cashier, entries } = setup();
    expect(
      fx.w('override.cancel', { operation: 'settings.update', target: IDLE }, cashier),
    ).toMatchObject({
      status: 'ok',
    });
    expect(entries('override.cancelled')).toEqual([
      expect.objectContaining({ actor_user_id: ids.cashier, target: IDLE, result: 'cancelled' }),
    ]);
  });

  it('a cancel for something that cannot be approved is refused and writes nothing (review 6/7 #4)', () => {
    const { fx, cashier, entries } = setup();
    expect(
      fx.w('override.cancel', { operation: 'settings.update', target: 'user:someone' }, cashier),
    ).toMatchObject({ error: { code: 'VALIDATION' } });
    expect(fx.w('override.cancel', { operation: 'x', target: IDLE }, cashier)).toMatchObject({
      error: { code: 'VALIDATION' },
    });
    expect(entries('override.cancelled')).toEqual([]);
  });

  it('an action a manager may not approve for a cashier is refused at the request', () => {
    const { ask, approvals, entries } = setup();
    const business = { name: 'New name', address: 'Somewhere' };
    expect(ask({ business }, undefined, undefined, { target: 'business' })).toMatchObject({
      error: { code: 'VALIDATION' },
    });
    expect(
      ask({ idleLockMinutes: 7 }, undefined, undefined, { operation: 'user.create' }),
    ).toMatchObject({ error: { code: 'VALIDATION' } });
    expect(approvals()).toEqual([]);
    // Each refusal is audited with its code (review 6/7 #5).
    expect(entries('override.denied').map((e) => JSON.parse(e['detail_json'] ?? '{}'))).toEqual([
      expect.objectContaining({ operation: 'settings.update', why: 'VALIDATION' }),
      expect.objectContaining({ operation: 'user.create', why: 'VALIDATION' }),
    ]);
  });
});

describe('one operation, once, within 60 s (AC-303)', () => {
  it('a replayed approval is refused', () => {
    const { fx, cashier, ask, approvalIdOf } = setup();
    const approvalId = approvalIdOf(ask({ idleLockMinutes: 7 }));
    expect(fx.w('settings.update', { idleLockMinutes: 7, approvalId }, cashier)).toMatchObject({
      status: 'ok',
    });
    expect(fx.w('settings.update', { idleLockMinutes: 7, approvalId }, cashier)).toMatchObject({
      error: { code: 'APPROVAL_USED' },
    });
  });

  it('an approval expires after 60 s', () => {
    const { fx, cashier, ask, approvalIdOf } = setup();
    const approvalId = approvalIdOf(ask({ idleLockMinutes: 7 }));
    fx.clock.advance(60_001);
    expect(fx.w('settings.update', { idleLockMinutes: 7, approvalId }, cashier)).toMatchObject({
      error: { code: 'APPROVAL_EXPIRED' },
    });
    expect(fx.db.prepare('SELECT idle_lock_minutes AS m FROM store_meta').get()).not.toEqual({
      m: 7,
    });
  });

  it('covers only the exact payload, the requester and the operation', () => {
    const { fx, ids, cashier, ask, approvalIdOf } = setup();
    const approvalId = approvalIdOf(ask({ idleLockMinutes: 7 }));
    expect(fx.w('settings.update', { idleLockMinutes: 8, approvalId }, cashier)).toMatchObject({
      error: { code: 'APPROVAL_INVALID' },
    });
    const other = fx.signIn(ids.cashier2, PINS.cashier2, 3);
    expect(fx.w('settings.update', { idleLockMinutes: 7, approvalId }, other, 3)).toMatchObject({
      error: { code: 'APPROVAL_INVALID' },
    });
    expect(
      fx.w('settings.update', { idleLockMinutes: 7, approvalId: newUuidV7() }, cashier),
    ).toMatchObject({ error: { code: 'APPROVAL_INVALID' } });
    // Still unused: the right request works.
    expect(fx.w('settings.update', { idleLockMinutes: 7, approvalId }, cashier)).toMatchObject({
      status: 'ok',
    });
  });

  it('every refused use of an approval is audited (review 6/7 #0)', () => {
    const { fx, ids, cashier, ask, approvalIdOf, entries } = setup();
    const approvalId = approvalIdOf(ask({ idleLockMinutes: 7 }));
    const bogus = newUuidV7();
    fx.w('settings.update', { idleLockMinutes: 7, approvalId: bogus }, cashier);
    fx.w('settings.update', { idleLockMinutes: 9, approvalId }, cashier);
    fx.w('settings.update', { idleLockMinutes: 7, approvalId }, cashier); // ok
    fx.w('settings.update', { idleLockMinutes: 7, approvalId }, cashier); // used
    const denials = entries('permission.denied').map((e) => ({
      actor: e['actor_user_id'],
      ...(JSON.parse(e['detail_json'] ?? '{}') as Record<string, unknown>),
    }));
    expect(denials).toEqual([
      expect.objectContaining({ actor: ids.cashier, why: 'APPROVAL_INVALID', approvalId: bogus }),
      expect.objectContaining({ why: 'APPROVAL_INVALID', approvalId }),
      expect.objectContaining({ why: 'APPROVAL_USED', approvalId }),
    ]);
  });

  it('the 60 s run on the service clock: setting the PC clock back does not extend them (review 6/7 #3)', () => {
    const { fx, cashier, ask, approvalIdOf } = setup();
    const approvalId = approvalIdOf(ask({ idleLockMinutes: 7 }));
    fx.clock.advance(61_000);
    fx.clock.jumpWall(-3_600_000); // an hour back: by the wall clock the approval is fresh again
    expect(fx.w('settings.update', { idleLockMinutes: 7, approvalId }, cashier)).toMatchObject({
      error: { code: 'APPROVAL_EXPIRED' },
    });
  });

  it('an approval does not lift other parts of the request', () => {
    const { fx, cashier, ask, approvalIdOf } = setup();
    const payload = { idleLockMinutes: 7, business: { name: 'Sneaky', address: 'Here' } };
    const approvalId = approvalIdOf(ask(payload));
    expect(fx.w('settings.update', { ...payload, approvalId }, cashier)).toMatchObject({
      error: { code: 'PERMISSION_DENIED' },
    });
  });
});
