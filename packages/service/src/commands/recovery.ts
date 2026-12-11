// T065 / US5: owner recovery (AC-501, AC-502, AC-504; FR-025; data-model.md recovery_code). The store
// holds exactly one open recovery code, as a slow hash. Using it sets a new owner password and issues
// the next code; a signed-in owner can also re-issue it after typing their password. Wrong codes wait
// like wrong sign-ins (AC-204), counted on the code row, so a restart does not reset them. A code is
// shown once: a replay returns only a marker (contracts/commands.md § redaction).
import { COMMANDS, newUuidV7 } from '@tindahanpos/contracts';
import { secretIssue, type Clock } from '@tindahanpos/domain';
import { defineCommand, type HandlerArgs } from '../bus.ts';
import { checkSecret, delayAfter, firstRefusalOfLockout, waitLeft } from '../auth/credentials.ts';
import type { Sessions } from '../auth/sessions.ts';
import { Rejection } from '../rejection.ts';
import { hashSecret, newRecoveryCode, normalizeRecoveryCode, verifySecret } from '../secrets.ts';
import { REPLAYED_SECRET } from './setup.ts';

interface CodeRow {
  code_id: string;
  code_hash: string;
  failed_count: number;
  locked_until_utc: string | null;
}

interface OwnerRow {
  user_id: string;
  username: string;
}

// With no open code a wrong code still costs one hash, so timing tells nothing.
let dummyHash: string | null = null;
const dummy = () => (dummyHash ??= hashSecret('NOT-A-REAL-RECOVERY-CODE'));

const badCode = () =>
  new Rejection('BAD_RECOVERY_CODE', 'This recovery code is not valid', { keepEffects: true });

/** Retires the open code and stores a new one; returns the new code (to show once). */
function issueNext(args: HandlerArgs<unknown>, nowIso: string): string {
  args.db
    .prepare('UPDATE recovery_code SET consumed_utc = ? WHERE consumed_utc IS NULL')
    .run(nowIso);
  const code = newRecoveryCode();
  args.db
    .prepare('INSERT INTO recovery_code (code_id, code_hash, issued_utc) VALUES (?, ?, ?)')
    .run(newUuidV7(), hashSecret(normalizeRecoveryCode(code)), nowIso);
  return code;
}

export function recoveryCommands(sessions: Sessions, clock: Clock) {
  return [
    defineCommand({
      type: 'auth.recoverOwner',
      kind: 'W',
      access: 'public',
      payload: COMMANDS['auth.recoverOwner'].payload,
      execute: (args) => {
        const nowMs = clock.nowMs();
        const nowIso = new Date(nowMs).toISOString();
        // The owner whose password is reset: the first owner set up who is still active.
        const owner = args.db
          .prepare(
            "SELECT user_id, username FROM app_user WHERE role = 'owner' AND active = 1 ORDER BY created_utc, user_id LIMIT 1",
          )
          .get() as OwnerRow | undefined;
        // The new password is checked first: a refusal here does not use up an attempt.
        const issue = owner ? secretIssue('owner', owner.username, args.payload.newPassword) : null;
        if (issue) throw new Rejection('VALIDATION', issue);

        const failed = (detail: Record<string, string | number>) =>
          args.audit({
            event: 'auth.recovery_failed',
            result: 'failed',
            actorUserId: null,
            target: owner ? `user:${owner.user_id}` : null,
            detail,
          });
        const row = args.db
          .prepare('SELECT * FROM recovery_code WHERE consumed_utc IS NULL')
          .get() as CodeRow | undefined;
        if (!row || !owner) {
          verifySecret(normalizeRecoveryCode(args.payload.recoveryCode), dummy());
          failed({ reason: row ? 'no_owner' : 'no_code' });
          throw badCode();
        }
        const { retryAfterSec, cutTo } = waitLeft(row.locked_until_utc, row.failed_count, nowMs);
        if (cutTo)
          args.db
            .prepare('UPDATE recovery_code SET locked_until_utc = ? WHERE code_id = ?')
            .run(cutTo, row.code_id);
        if (retryAfterSec > 0) {
          const until = cutTo ?? row.locked_until_utc ?? '';
          if (firstRefusalOfLockout(`recovery_code:${row.code_id}`, until))
            failed({ reason: 'waiting', retryAfterSec });
          throw new Rejection('LOCKED_OUT', 'Too many wrong codes. Wait, then try again.', {
            retryable: true,
            keepEffects: true,
            details: { retryAfterSec },
          });
        }
        if (!verifySecret(normalizeRecoveryCode(args.payload.recoveryCode), row.code_hash)) {
          const count = row.failed_count + 1;
          const wait = delayAfter(count);
          args.db
            .prepare(
              'UPDATE recovery_code SET failed_count = ?, locked_until_utc = ? WHERE code_id = ?',
            )
            .run(count, wait > 0 ? new Date(nowMs + wait * 1000).toISOString() : null, row.code_id);
          failed({
            reason: 'wrong_code',
            failedCount: count,
            ...(wait > 0 ? { retryAfterSec: wait } : {}),
          });
          throw badCode();
        }

        sessions.endUser(args, owner.user_id, 'secret_reset');
        args.db
          .prepare(
            `UPDATE app_user SET secret_hash = ?, failed_count = 0, locked_until_utc = NULL,
               updated_utc = ? WHERE user_id = ?`,
          )
          .run(hashSecret(args.payload.newPassword), nowIso, owner.user_id);
        const newRecoveryCode = issueNext(args, nowIso);
        args.audit({
          event: 'auth.recovery_used',
          result: 'ok',
          actorUserId: owner.user_id,
          target: `user:${owner.user_id}`,
        });
        return { newRecoveryCode };
      },
      redact: () => REPLAYED_SECRET,
    }),
    defineCommand({
      type: 'auth.reissueRecoveryCode',
      kind: 'W',
      payload: COMMANDS['auth.reissueRecoveryCode'].payload,
      execute: (args) => {
        // Owners only (spec US5): a role rule, not a permission in the matrix.
        const actor = args.ctx.actor;
        if (!actor) throw new Rejection('NOT_SIGNED_IN', 'Sign in first', { retryable: true });
        if (actor.role !== 'owner') {
          args.audit({
            event: 'permission.denied',
            result: 'denied',
            actorUserId: actor.userId,
            target: 'recovery_code',
            detail: { operation: args.type, permission: 'owner' },
          });
          throw new Rejection('PERMISSION_DENIED', 'Only an owner can do this', {
            keepEffects: true,
          });
        }
        // The owner types their password again (wrong ones count toward their sign-in delay).
        checkSecret(
          args,
          actor.userId,
          args.payload.password,
          clock.nowMs(),
          'reissueRecoveryCode',
        );
        const recoveryCode = issueNext(args, new Date(clock.nowMs()).toISOString());
        args.audit({
          event: 'auth.recovery_reissued',
          result: 'ok',
          actorUserId: actor.userId,
          target: 'recovery_code',
        });
        return { recoveryCode };
      },
      redact: () => REPLAYED_SECRET,
    }),
  ];
}
