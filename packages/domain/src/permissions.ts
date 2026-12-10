// T039: the S1 permission matrix as data (spec.md "Permission matrix"), plus the secret policy
// (FR-021). The service is the only place these are enforced (FR-020); the renderer uses the list it
// gets at sign-in only to hide controls.

export type Role = 'owner' | 'manager' | 'cashier';

export const PERMISSIONS = [
  /** Sign in, lock and unlock the own session. */
  'session.own',
  /** Create, deactivate and change the role of users. */
  'user.manage',
  'user.resetCashierPin',
  /** Reset the password of a manager or owner. */
  'user.resetPassword',
  'secret.changeOwn',
  /** Edit business and register details. */
  'settings.business',
  'settings.idleLock',
  'audit.view',
  'audit.export',
  'backup.now',
  'diag.view',
  /** Open, reset and delete the training store (only while fiscal_status = not_activated). */
  'training.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const MANAGER: readonly Permission[] = [
  'session.own',
  'user.resetCashierPin',
  'secret.changeOwn',
  'settings.idleLock',
  'audit.view',
  'audit.export',
  'backup.now',
  'diag.view',
  'training.manage',
];

export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  owner: PERMISSIONS,
  manager: MANAGER,
  cashier: ['session.own', 'secret.changeOwn'],
};

/** Permissions a cashier may use once with a manager's approval (US3). */
export const OVERRIDABLE: readonly Permission[] = ['settings.idleLock', 'audit.view'];

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

/** Cashiers use a 4–6 digit PIN; owners and managers a password of at least 8 characters. */
export const secretKindOf = (role: Role): 'pin' | 'password' =>
  role === 'cashier' ? 'pin' : 'password';

/** FR-021: why this secret is not allowed for this account, or null when it is. */
export function secretIssue(role: Role, username: string, secret: string): string | null {
  if (role === 'cashier') return /^\d{4,6}$/.test(secret) ? null : 'Cashiers use a 4–6 digit PIN';
  if (secret.length < 8) return 'Owners and managers use a password of at least 8 characters';
  if (secret.length > 128) return 'At most 128 characters';
  if (secret.trim().toLowerCase() === username.trim().toLowerCase()) {
    return 'The password must not be the username';
  }
  return null;
}
