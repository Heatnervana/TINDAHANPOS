// The auth.* commands and session.touch (task T040; contracts/commands.md; AC-203, AC-204).
import { COMMANDS } from '@tindahanpos/contracts';
import { secretIssue, type Clock } from '@tindahanpos/domain';
import { defineCommand, type HandlerArgs } from '../bus.ts';
import { Rejection } from '../rejection.ts';
import { hashSecret } from '../secrets.ts';
import type { Sessions } from './sessions.ts';
import { authorize, checkSecret, permissionsOf, type UserRow } from './credentials.ts';

const userSummary = (u: UserRow) => ({
  userId: u.user_id,
  displayName: u.display_name,
  role: u.role,
  secretKind: u.secret_kind,
});

/** Replays never hand out a token again (contracts: replayedSession). */
const replayed = () => ({ replayed: true as const });

export function authCommands(sessions: Sessions, clock: Clock) {
  const signInAs = (args: HandlerArgs<unknown>, user: UserRow, via: string) => {
    const session = sessions.start(args, user.user_id);
    args.audit({
      event: 'auth.signin',
      result: 'ok',
      actorUserId: user.user_id,
      target: `user:${user.user_id}`,
      detail: { via },
    });
    return sessions.info(session, user.role);
  };

  return [
    defineCommand({
      type: 'auth.signIn',
      kind: 'W',
      access: 'public',
      payload: COMMANDS['auth.signIn'].payload,
      execute: (args) => {
        const user = checkSecret(
          args,
          args.payload.userId,
          args.payload.secret,
          clock.nowMs(),
          'signIn',
        );
        return {
          session: signInAs(args, user, 'signIn'),
          user: userSummary(user),
          permissions: permissionsOf(user.role),
        };
      },
      redact: replayed,
    }),
    defineCommand({
      type: 'auth.lock',
      kind: 'W',
      access: 'session',
      payload: COMMANDS['auth.lock'].payload,
      execute: (args) => {
        const session = args.ctx.session;
        if (!session || session.locked) return {};
        args.audit({
          event: 'session.locked',
          result: 'ok',
          actorUserId: session.userId,
          detail: { cause: 'manual' },
        });
        sessions.setLocked(args, session.token, true);
        return {};
      },
    }),
    defineCommand({
      type: 'auth.unlock',
      kind: 'W',
      access: 'session',
      payload: COMMANDS['auth.unlock'].payload,
      execute: (args) => {
        const session = args.ctx.session;
        if (!session) throw new Rejection('NOT_SIGNED_IN', 'Sign in first', { retryable: true });
        const user = checkSecret(
          args,
          args.payload.userId,
          args.payload.secret,
          clock.nowMs(),
          'unlock',
        );
        if (user.user_id === session.userId) {
          args.audit({ event: 'session.unlocked', result: 'ok', actorUserId: user.user_id });
          sessions.setLocked(args, session.token, false);
          return { session: sessions.info(session, user.role) };
        }
        // Someone else at the locked screen: the locked session ends and theirs starts (AC-203).
        return { session: signInAs(args, user, 'switch') };
      },
      redact: replayed,
    }),
    defineCommand({
      type: 'auth.signOut',
      kind: 'W',
      access: 'session',
      payload: COMMANDS['auth.signOut'].payload,
      execute: (args) => {
        const session = args.ctx.session;
        if (!session) return {};
        sessions.endWindow(args, 'signout');
        args.audit({ event: 'auth.signout', result: 'ok', actorUserId: session.userId });
        return {};
      },
    }),
    defineCommand({
      type: 'auth.changeOwnSecret',
      kind: 'W',
      payload: COMMANDS['auth.changeOwnSecret'].payload,
      execute: (args) => {
        const actor = authorize(args, 'secret.changeOwn');
        const user = checkSecret(
          args,
          actor.userId,
          args.payload.current,
          clock.nowMs(),
          'changeOwnSecret',
        );
        const issue = secretIssue(user.role, user.username, args.payload.next);
        if (issue) throw new Rejection('VALIDATION', issue);
        args.db
          .prepare('UPDATE app_user SET secret_hash = ?, updated_utc = ? WHERE user_id = ?')
          .run(hashSecret(args.payload.next), new Date(clock.nowMs()).toISOString(), user.user_id);
        args.audit({
          event: 'user.secret_changed',
          result: 'ok',
          actorUserId: actor.userId,
          target: `user:${user.user_id}`,
        });
        return {};
      },
    }),
    defineCommand({
      type: 'session.touch',
      kind: 'R*',
      access: 'public',
      payload: COMMANDS['session.touch'].payload,
      execute: ({ ctx }) => {
        if (ctx.session && !ctx.session.locked) sessions.touch(ctx.session.token);
        return {};
      },
    }),
  ];
}
