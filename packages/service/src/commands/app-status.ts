// T032: app.status and the sign-in list (data-model.md state diagram; AC-105).
// Modes: noStore | ready | training | recovery | upgradeFailed. The full startup checks (integrity,
// audit chain, pre-migration snapshot) are T048; until then the host opens the store and migrates.
import { COMMANDS } from '@tindahanpos/contracts';
import type { Db } from '@tindahanpos/store-sqlite';
import { defineCommand } from '../bus.ts';

export type AppMode = 'noStore' | 'ready' | 'training' | 'recovery' | 'upgradeFailed';

export interface AppStatus {
  mode: AppMode;
  store?: { storeId: string; kind: 'real' | 'training'; businessName: string };
  appVersion: string;
  schemaVersion: number | null;
  diskState: 'ok' | 'warning' | 'critical';
}

export function statusCommand(status: () => AppStatus) {
  return defineCommand({
    type: 'app.status',
    kind: 'R',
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
  payload: COMMANDS['auth.listUsers'].payload,
  execute: ({ db }) => listActiveUsers(db),
});

/** session.touch is a heartbeat; with no sessions yet (US2) there is nothing to extend. */
export const touchCommand = defineCommand({
  type: 'session.touch',
  kind: 'R*',
  payload: COMMANDS['session.touch'].payload,
  execute: () => ({}),
});
