// T032: app.status and the sign-in list (data-model.md state diagram; AC-105).
// Modes: starting (the store is being opened or upgraded; only app.status answers) | noStore | ready
// | training | recovery | refused | upgradeFailed. The startup checks are in startup.ts (T048).
import { COMMANDS, type ResultOf } from '@tindahanpos/contracts';
import type { Db } from '@tindahanpos/store-sqlite';
import { defineCommand } from '../bus.ts';

import type { ProblemReason, StartProblem } from '../startup.ts';

export type AppMode =
  'starting' | 'noStore' | 'ready' | 'training' | 'recovery' | 'refused' | 'upgradeFailed';

export interface AppStatus {
  mode: AppMode;
  store?: { storeId: string; kind: 'real' | 'training'; businessName: string };
  appVersion: string;
  schemaVersion: number | null;
  diskState: 'ok' | 'warning' | 'critical';
  /** Why the store is not open (recovery, refused, upgradeFailed). */
  problem?: StartProblem;
  /** The audit chain check failed in this run (AC-403). */
  auditIntegrity?: { firstBadSeq: number };
}

// Compile-time check: the modes and problem reasons here and in the contract are the same set.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Contract = ResultOf<'app.status'>;
true satisfies Same<AppMode, Contract['mode']>;
true satisfies Same<ProblemReason, NonNullable<Contract['problem']>['reason']>;

export function statusCommand(status: () => AppStatus) {
  return defineCommand({
    type: 'app.status',
    kind: 'R',
    access: 'public',
    payload: COMMANDS['app.status'].payload,
    execute: () => status(),
  });
}

export interface UserSummary {
  userId: string;
  displayName: string;
  role: 'owner' | 'manager' | 'cashier';
  secretKind: 'pin' | 'password';
}

/** Active users for the sign-in screen: names and roles only, never hashes. */
export function listActiveUsers(db: Db): UserSummary[] {
  return (
    db
      .prepare(
        `SELECT user_id, display_name, role, secret_kind FROM app_user WHERE active = 1
         ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, display_name`,
      )
      .all() as Array<{
      user_id: string;
      display_name: string;
      role: UserSummary['role'];
      secret_kind: UserSummary['secretKind'];
    }>
  ).map((r) => ({
    userId: r.user_id,
    displayName: r.display_name,
    role: r.role,
    secretKind: r.secret_kind,
  }));
}

export const listUsersCommand = defineCommand({
  type: 'auth.listUsers',
  kind: 'R',
  access: 'public',
  payload: COMMANDS['auth.listUsers'].payload,
  execute: ({ db }) => listActiveUsers(db),
});
