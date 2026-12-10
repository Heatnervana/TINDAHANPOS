// T041: user.create | update | setActive | resetSecret (AC-201, AC-202, AC-205, AC-206; FR-020, FR-024).
// Users are never deleted, only deactivated, so their past audit entries stay attributed to them.
import { COMMANDS, newUuidV7 } from '@tindahanpos/contracts';
import { secretIssue, secretKindOf, type Clock, type Role } from '@tindahanpos/domain';
import { defineCommand, type HandlerArgs } from '../bus.ts';
import { authorize, findUser, type UserRow } from '../auth/credentials.ts';
import type { Sessions } from '../auth/sessions.ts';
import { Rejection } from '../rejection.ts';
import { hashSecret } from '../secrets.ts';

const LAST_OWNER_MESSAGE =
  'The store needs at least one active owner. Make another user an owner first.';

function target(args: HandlerArgs<unknown>, userId: string): UserRow {
  const user = findUser(args, userId);
  if (!user) throw new Rejection('VALIDATION', 'No user with this id');
  return user;
}

/** FR-024: true when `user` is the only active owner (the schema trigger is the backstop). */
function isLastOwner(args: HandlerArgs<unknown>, user: UserRow): boolean {
  if (user.role !== 'owner' || user.active !== 1) return false;
  const others = args.db
    .prepare(
      "SELECT count(*) AS n FROM app_user WHERE role = 'owner' AND active = 1 AND user_id <> ?",
    )
    .get(user.user_id) as { n: number };
  return others.n === 0;
}

export function userCommands(sessions: Sessions, clock: Clock) {
  const now = () => new Date(clock.nowMs()).toISOString();

  return [
    defineCommand({
      type: 'user.list',
      kind: 'R',
      payload: COMMANDS['user.list'].payload,
      execute: (args) => {
        authorize(args, 'user.manage');
        const rows = args.db
          .prepare(
            `SELECT * FROM app_user
             ORDER BY active DESC, CASE role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, display_name`,
          )
          .all() as UserRow[];
        return rows.map((u) => ({
          userId: u.user_id,
          displayName: u.display_name,
          username: u.username,
          role: u.role,
          secretKind: u.secret_kind,
          active: u.active === 1,
        }));
      },
    }),
    defineCommand({
      type: 'user.create',
      kind: 'W',
      payload: COMMANDS['user.create'].payload,
      execute: (args) => {
        const actor = authorize(args, 'user.manage');
        const { displayName, username, role, secret } = args.payload;
        const taken = args.db.prepare('SELECT 1 FROM app_user WHERE username = ?').get(username);
        if (taken) throw new Rejection('USERNAME_TAKEN', 'This username is already used');
        const userId = newUuidV7(clock.nowMs());
        const at = now();
        args.db
          .prepare(
            `INSERT INTO app_user (user_id, username, display_name, role, secret_kind, secret_hash,
               active, created_utc, updated_utc) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
          )
          .run(userId, username, displayName, role, secretKindOf(role), hashSecret(secret), at, at);
        args.audit({
          event: 'user.created',
          result: 'ok',
          actorUserId: actor.userId,
          target: `user:${userId}`,
          detail: { after: { displayName, username, role } },
        });
        return { userId };
      },
    }),
    defineCommand({
      type: 'user.update',
      kind: 'W',
      payload: COMMANDS['user.update'].payload,
      execute: (args) => {
        const actor = authorize(args, 'user.manage');
        const user = target(args, args.payload.userId);
        const before: Record<string, string> = {};
        const after: Record<string, string> = {};
        if (args.payload.displayName !== undefined) {
          before['displayName'] = user.display_name;
          after['displayName'] = args.payload.displayName;
        }
        const role: Role | undefined = args.payload.role;
        if (role !== undefined) {
          if (secretKindOf(role) !== user.secret_kind) {
            throw new Rejection(
              'VALIDATION',
              'Cashiers use a PIN and owners and managers a password: create a new account for this person instead',
            );
          }
          if (role !== 'owner' && isLastOwner(args, user)) {
            throw new Rejection('LAST_OWNER', LAST_OWNER_MESSAGE);
          }
          before['role'] = user.role;
          after['role'] = role;
        }
        args.db
          .prepare(
            'UPDATE app_user SET display_name = ?, role = ?, updated_utc = ? WHERE user_id = ?',
          )
          .run(after['displayName'] ?? user.display_name, role ?? user.role, now(), user.user_id);
        args.audit({
          event: 'user.updated',
          result: 'ok',
          actorUserId: actor.userId,
          target: `user:${user.user_id}`,
          detail: { before, after },
        });
        return {};
      },
    }),
    defineCommand({
      type: 'user.setActive',
      kind: 'W',
      payload: COMMANDS['user.setActive'].payload,
      execute: (args) => {
        const actor = authorize(args, 'user.manage');
        const user = target(args, args.payload.userId);
        const active = args.payload.active;
        if ((user.active === 1) === active) return {};
        if (!active && isLastOwner(args, user)) {
          throw new Rejection('LAST_OWNER', LAST_OWNER_MESSAGE);
        }
        if (!active) sessions.endUser(args, user.user_id, 'deactivated');
        args.db
          .prepare('UPDATE app_user SET active = ?, updated_utc = ? WHERE user_id = ?')
          .run(active ? 1 : 0, now(), user.user_id);
        args.audit({
          event: active ? 'user.activated' : 'user.deactivated',
          result: 'ok',
          actorUserId: actor.userId,
          target: `user:${user.user_id}`,
          detail: { before: { active: !active }, after: { active } },
        });
        return {};
      },
    }),
    defineCommand({
      type: 'user.resetSecret',
      kind: 'W',
      payload: COMMANDS['user.resetSecret'].payload,
      execute: (args) => {
        // Everyone who may reset any secret may reset a PIN: check that first, so a role with no
        // reset permission learns nothing about the target.
        const targetRef = `user:${args.payload.userId}`;
        let actor = authorize(args, 'user.resetCashierPin', targetRef);
        const user = target(args, args.payload.userId);
        if (user.role !== 'cashier') actor = authorize(args, 'user.resetPassword', targetRef);
        const issue = secretIssue(user.role, user.username, args.payload.newSecret);
        if (issue) throw new Rejection('VALIDATION', issue);
        sessions.endUser(args, user.user_id, 'secret_reset');
        args.db
          .prepare(
            `UPDATE app_user SET secret_hash = ?, failed_count = 0, locked_until_utc = NULL,
               updated_utc = ? WHERE user_id = ?`,
          )
          .run(hashSecret(args.payload.newSecret), now(), user.user_id);
        args.audit({
          event: 'user.secret_reset',
          result: 'ok',
          actorUserId: actor.userId,
          target: `user:${user.user_id}`,
        });
        return {};
      },
    }),
  ];
}
