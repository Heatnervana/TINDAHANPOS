// T064 / US5: owner recovery with the one-time offline recovery code (AC-501, AC-502, AC-504;
// FR-025; data-model.md recovery_code). The code is never stored in plain text and never kept in
// operation_result (contracts/commands.md § redaction).
import { newUuidV7 } from '@tindahanpos/contracts';
import { describe, expect, it } from 'vitest';
import { attach, OWNER_PASSWORD, PASSWORDS, realStore } from './store-fixture.ts';

const NEW_PASSWORD = 'new-owner-pass-2';

function setup() {
  const fx = realStore();
  const recover = (recoveryCode: string, newPassword = NEW_PASSWORD, opId = newUuidV7()) =>
    fx.send({
      opId,
      type: 'auth.recoverOwner',
      v: 1,
      payload: { recoveryCode, newPassword },
    });
  const codes = () =>
    fx.db
      .prepare('SELECT code_hash, consumed_utc, failed_count, locked_until_utc FROM recovery_code')
      .all() as Array<{
      code_hash: string;
      consumed_utc: string | null;
      failed_count: number;
      locked_until_utc: string | null;
    }>;
  const results = () =>
    (
      fx.db.prepare('SELECT result_json FROM operation_result').all() as Array<{
        result_json: string;
      }>
    ).map((r) => r.result_json);
  return { fx, recover, codes, results };
}

describe('recover the owner with the recovery code (AC-501)', () => {
  it('sets a new password, issues a new code once, and the old code stops working', () => {
    const { fx, recover, codes, results } = setup();
    const res = recover(fx.recoveryCode);
    expect(res).toMatchObject({ status: 'ok', result: { newRecoveryCode: expect.any(String) } });
    const next = (res.result as { newRecoveryCode: string }).newRecoveryCode;
    expect(next).not.toBe(fx.recoveryCode);
    // The owner signs in with the new password; the old one no longer works.
    expect(fx.signIn(fx.ownerId, NEW_PASSWORD, 2)).toEqual(expect.any(String));
    expect(
      fx.w('auth.signIn', { userId: fx.ownerId, secret: OWNER_PASSWORD }, undefined, 3),
    ).toMatchObject({ error: { code: 'BAD_CREDENTIALS' } });
    // The old code is used up; exactly one open code, never in plain text.
    expect(recover(fx.recoveryCode, 'another-pass-3')).toMatchObject({
      error: { code: 'BAD_RECOVERY_CODE' },
    });
    expect(codes().filter((c) => c.consumed_utc === null)).toHaveLength(1);
    const stored = JSON.stringify(codes()) + results().join('');
    expect(stored).not.toContain(next);
    expect(stored).not.toContain(next.replace(/-/g, ''));
    expect(stored).not.toContain(fx.recoveryCode);
    expect(stored).not.toContain(NEW_PASSWORD);
    // The new code works in turn.
    expect(recover(next, 'third-pass-4')).toMatchObject({ status: 'ok' });
    expect(fx.audit().filter((a) => a.event === 'auth.recovery_used')).toHaveLength(2);
  });

  it('accepts the code as typed by hand: lower case, spaces, O for 0', () => {
    const { fx, recover } = setup();
    const typed = fx.recoveryCode.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o');
    expect(recover(typed)).toMatchObject({ status: 'ok' });
  });

  it('ends the owner’s open sessions and clears their sign-in delay', () => {
    const { fx, recover } = setup();
    const token = fx.signIn(fx.ownerId, OWNER_PASSWORD, 1);
    for (let i = 0; i < 6; i++)
      fx.w('auth.signIn', { userId: fx.ownerId, secret: 'wrong-pass-9' }, undefined, 4);
    expect(recover(fx.recoveryCode)).toMatchObject({ status: 'ok' });
    expect(fx.r('settings.get', {}, token, 1)).toMatchObject({ error: { code: 'SESSION_ENDED' } });
    expect(fx.signIn(fx.ownerId, NEW_PASSWORD, 2)).toEqual(expect.any(String));
  });

  it('a retry with the same opId returns the replay marker, never the code again', () => {
    const { fx, recover } = setup();
    const opId = newUuidV7();
    expect(recover(fx.recoveryCode, NEW_PASSWORD, opId)).toMatchObject({ status: 'ok' });
    expect(recover(fx.recoveryCode, NEW_PASSWORD, opId)).toMatchObject({
      status: 'ok',
      result: { replayed: true, recoveryCodeShown: true },
    });
  });

  it('a password that breaks the policy is refused and the code is not used', () => {
    const { fx, recover, codes } = setup();
    expect(recover(fx.recoveryCode, 'short')).toMatchObject({ error: { code: 'VALIDATION' } });
    expect(recover(fx.recoveryCode, 'owner1')).toMatchObject({ error: { code: 'VALIDATION' } });
    expect(codes()).toEqual([expect.objectContaining({ consumed_utc: null, failed_count: 0 })]);
    expect(recover(fx.recoveryCode)).toMatchObject({ status: 'ok' });
  });
});

describe('wrong codes are delayed like sign-in (AC-502)', () => {
  it('5 wrong codes in a row → wait; each failure audited without the code', () => {
    const { fx, recover, codes } = setup();
    for (let i = 0; i < 4; i++)
      expect(recover('AAAAA-BBBBB-CCCCC-DDDDD')).toMatchObject({
        error: { code: 'BAD_RECOVERY_CODE' },
      });
    expect(codes()[0]).toMatchObject({ failed_count: 4, locked_until_utc: null });
    expect(recover('AAAAA-BBBBB-CCCCC-DDDDD')).toMatchObject({
      error: { code: 'BAD_RECOVERY_CODE' },
    });
    // Now even the right code waits.
    expect(recover(fx.recoveryCode)).toMatchObject({
      error: { code: 'LOCKED_OUT', retryable: true, details: { retryAfterSec: 30 } },
    });
    fx.clock.advance(30_001);
    expect(recover(fx.recoveryCode)).toMatchObject({ status: 'ok' });
    const failed = fx.audit().filter((a) => a.event === 'auth.recovery_failed');
    expect(failed.length).toBeGreaterThanOrEqual(6);
    expect(JSON.stringify(fx.audit())).not.toContain('AAAAA');
  });

  it('caps the wait when the PC clock is set back (review T073 auth-1)', () => {
    const { fx, recover } = setup();
    for (let i = 0; i < 5; i++) recover('AAAAA-BBBBB-CCCCC-DDDDD');
    fx.clock.jumpWall(-24 * 3_600_000);
    expect(recover(fx.recoveryCode)).toMatchObject({
      error: { code: 'LOCKED_OUT', details: { retryAfterSec: 30 } },
    });
    fx.clock.advance(30_001);
    expect(recover(fx.recoveryCode)).toMatchObject({ status: 'ok' });
  });

  it('writes one audit entry per lockout, not one per refused try (review T073 recovery-2)', () => {
    const { fx, recover } = setup();
    for (let i = 0; i < 5; i++) recover('AAAAA-BBBBB-CCCCC-DDDDD');
    const before = fx.audit().length;
    for (let i = 0; i < 50; i++)
      expect(recover('AAAAA-BBBBB-CCCCC-DDDDD')).toMatchObject({ error: { code: 'LOCKED_OUT' } });
    expect(fx.audit().length - before).toBe(1);
  });

  it('the delay survives a restart', () => {
    const { fx, recover } = setup();
    for (let i = 0; i < 5; i++) recover('AAAAA-BBBBB-CCCCC-DDDDD');
    fx.close();
    const again = attach(fx);
    expect(
      again.send({
        opId: newUuidV7(),
        type: 'auth.recoverOwner',
        v: 1,
        payload: { recoveryCode: fx.recoveryCode, newPassword: NEW_PASSWORD },
      }),
    ).toMatchObject({ error: { code: 'LOCKED_OUT' } });
  });
});

describe('re-issue the recovery code (AC-504)', () => {
  it('a signed-in owner with their password gets a new code; the old one stops working', () => {
    const { fx, recover, codes, results } = setup();
    const token = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    const res = fx.w('auth.reissueRecoveryCode', { password: OWNER_PASSWORD }, token);
    expect(res).toMatchObject({ status: 'ok', result: { recoveryCode: expect.any(String) } });
    const next = (res.result as { recoveryCode: string }).recoveryCode;
    expect(recover(fx.recoveryCode)).toMatchObject({ error: { code: 'BAD_RECOVERY_CODE' } });
    expect(codes().filter((c) => c.consumed_utc === null)).toHaveLength(1);
    expect(results().join('')).not.toContain(next);
    expect(fx.audit().filter((e) => e.event === 'auth.recovery_reissued')).toEqual([
      expect.objectContaining({ actor_user_id: fx.ownerId }),
    ]);
    expect(recover(next)).toMatchObject({ status: 'ok' });
  });

  it('a wrong password is refused, counted, and the code is unchanged', () => {
    const { fx, recover } = setup();
    const token = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    expect(fx.w('auth.reissueRecoveryCode', { password: 'wrong-pass-9' }, token)).toMatchObject({
      error: { code: 'BAD_CREDENTIALS' },
    });
    expect(recover(fx.recoveryCode)).toMatchObject({ status: 'ok' });
  });

  it('only an owner may re-issue it', () => {
    const { fx, recover } = setup();
    const owner = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    const ids = fx.staff();
    const manager = fx.signIn(ids.manager, PASSWORDS.manager, 2);
    expect(
      fx.w('auth.reissueRecoveryCode', { password: PASSWORDS.manager }, manager, 2),
    ).toMatchObject({ error: { code: 'PERMISSION_DENIED' } });
    expect(fx.lastAudit()).toMatchObject({ event: 'permission.denied' });
    expect(owner).toEqual(expect.any(String));
    expect(recover(fx.recoveryCode)).toMatchObject({ status: 'ok' });
  });
});
