// Secret checks with the progressive delay (AC-204, FR-022; data-model.md app_user.failed_count and
// locked_until_utc). After 5 wrong secrets in a row the account waits 30 s, doubling with each further
// wrong secret up to 5 min. The counters live in the store, so a restart does not reset them. Every
// failure is audited, never with the secret.
import { can, ROLE_PERMISSIONS, type Permission, type Role } from '@tindahanpos/domain';
import type { Actor, HandlerArgs } from '../bus.ts';
import { Rejection } from '../rejection.ts';
import { hashSecret, verifySecret } from '../secrets.ts';

export const FREE_ATTEMPTS = 5;
const FIRST_DELAY_SEC = 30;
const MAX_DELAY_SEC = 300;

/** Seconds to wait after `failedCount` wrong secrets in a row (0 = no wait). */
export function delayAfter(failedCount: number): number {
  if (failedCount < FREE_ATTEMPTS) return 0;
  return Math.min(FIRST_DELAY_SEC * 2 ** (failedCount - FREE_ATTEMPTS), MAX_DELAY_SEC);
}

/**
 * The wait still to run for a stored deadline, never longer than the delay the failures earned. The
 * deadline is wall-clock time; a PC clock set back would otherwise stretch it to hours or days (review
 * T073 auth-1). `cutTo` is the shortened deadline to store when the stored one was too far ahead.
 */
export function waitLeft(
  lockedUntilUtc: string | null,
  failedCount: number,
  nowMs: number,
): { retryAfterSec: number; cutTo: string | null } {
  const until = lockedUntilUtc ? Date.parse(lockedUntilUtc) : 0;
  if (!(until > nowMs)) return { retryAfterSec: 0, cutTo: null };
  const capMs = delayAfter(failedCount) * 1000;
  if (until - nowMs > capMs)
    return {
      retryAfterSec: Math.ceil(capMs / 1000),
      cutTo: capMs > 0 ? new Date(nowMs + capMs).toISOString() : null,
    };
  return { retryAfterSec: Math.ceil((until - nowMs) / 1000), cutTo: null };
}

/**
 * True for the first refused try of one lockout (per account or recovery code). The others are not
 * audited: a refused try costs no hashing, so auditing each one would let anyone at the sign-in
 * screen fill the append-only audit table (review T073 recovery-2). Kept per service run; after a
 * restart the next refused try is recorded once more.
 */
const auditedLockouts = new Map<string, string>();
export function firstRefusalOfLockout(key: string, lockedUntilUtc: string): boolean {
  if (auditedLockouts.get(key) === lockedUntilUtc) return false;
  auditedLockouts.set(key, lockedUntilUtc);
  return true;
}

export interface UserRow {
  user_id: string;
  username: string;
  display_name: string;
  role: Role;
  secret_kind: 'pin' | 'password';
  secret_hash: string;
  active: number;
  failed_count: number;
  locked_until_utc: string | null;
}

export function findUser(args: HandlerArgs<unknown>, userId: string): UserRow | undefined {
  return args.db.prepare('SELECT * FROM app_user WHERE user_id = ?').get(userId) as
    UserRow | undefined;
}

// Unknown and inactive accounts still cost one hash, so timing does not tell them apart.
let dummyHash: string | null = null;
const dummy = () => (dummyHash ??= hashSecret('not-a-real-secret'));

const badCredentials = () =>
  new Rejection('BAD_CREDENTIALS', 'Wrong name or secret', { keepEffects: true });

/**
 * Checks a secret typed for an account. On success the counters reset and the user is returned;
 * otherwise this throws BAD_CREDENTIALS or LOCKED_OUT and keeps the counter and audit entry.
 */
export function checkSecret(
  args: HandlerArgs<unknown>,
  userId: string,
  secret: string,
  nowMs: number,
  during: string,
): UserRow {
  const user = findUser(args, userId);
  const failed = (detail: Record<string, string | number | boolean>) =>
    args.audit({
      event: 'auth.signin_failed',
      result: 'failed',
      actorUserId: user?.active ? user.user_id : null,
      target: `user:${userId}`,
      detail: { during, ...detail },
    });

  if (!user || user.active !== 1) {
    verifySecret(secret, dummy());
    failed({ reason: user ? 'inactive' : 'unknown' });
    throw badCredentials();
  }
  const { retryAfterSec, cutTo } = waitLeft(user.locked_until_utc, user.failed_count, nowMs);
  if (cutTo)
    args.db
      .prepare('UPDATE app_user SET locked_until_utc = ? WHERE user_id = ?')
      .run(cutTo, user.user_id);
  if (retryAfterSec > 0) {
    const until = cutTo ?? user.locked_until_utc ?? '';
    if (firstRefusalOfLockout(`user:${user.user_id}`, until))
      failed({ reason: 'waiting', retryAfterSec });
    throw new Rejection('LOCKED_OUT', 'Too many wrong attempts. Wait, then try again.', {
      retryable: true,
      keepEffects: true,
      details: { retryAfterSec },
    });
  }
  if (!verifySecret(secret, user.secret_hash)) {
    const count = user.failed_count + 1;
    const wait = delayAfter(count);
    const until = wait > 0 ? new Date(nowMs + wait * 1000).toISOString() : null;
    args.db
      .prepare('UPDATE app_user SET failed_count = ?, locked_until_utc = ? WHERE user_id = ?')
      .run(count, until, user.user_id);
    failed({ reason: 'wrong_secret', failedCount: count });
    if (wait > 0) {
      args.audit({
        event: 'auth.locked_out',
        result: 'denied',
        actorUserId: user.user_id,
        target: `user:${user.user_id}`,
        detail: { failedCount: count, retryAfterSec: wait },
      });
    }
    throw badCredentials();
  }
  if (user.failed_count !== 0 || user.locked_until_utc !== null) {
    args.db
      .prepare('UPDATE app_user SET failed_count = 0, locked_until_utc = NULL WHERE user_id = ?')
      .run(user.user_id);
  }
  return user;
}

export const permissionsOf = (role: Role): Permission[] => [...ROLE_PERMISSIONS[role]];

/**
 * FR-020: refuses an actor whose role lacks the permission. The denial is audited with the actor
 * and the operation (AC-202), and nothing else the command did is kept.
 */
export function authorize(
  args: HandlerArgs<unknown>,
  permission: Permission,
  target?: string,
): Actor {
  const actor = args.ctx.actor;
  if (!actor) throw new Rejection('NOT_SIGNED_IN', 'Sign in first', { retryable: true });
  if (can(actor.role, permission)) return actor;
  args.audit({
    event: 'permission.denied',
    result: 'denied',
    actorUserId: actor.userId,
    target: target ?? null,
    detail: { operation: args.type, permission },
  });
  throw new Rejection('PERMISSION_DENIED', 'Your role does not allow this', { keepEffects: true });
}
