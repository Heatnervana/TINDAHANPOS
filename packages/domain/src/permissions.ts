// T039: the S1 permission matrix as data (spec.md "Permission matrix"), plus the secret policy
// (FR-021). The service is the only place these are enforced (FR-020); the renderer uses the list it
// gets at sign-in only to hide controls.
import { canonicalJson } from './canonical.ts';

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
  // S2 First Sale (specs/002-first-sale/research.md R-210)
  /** Add, edit and turn off products. */
  'catalog.manage',
  /** Open an own shift, sell in it, print and reprint own receipts. */
  'sale.sell',
  /** Close another person's shift. */
  'shift.closeAny',
  /** Reprint and see anyone's sales. */
  'receipt.reprintAny',
  'day.summary',
  /** Tax status, VAT rate and the senior/PWD discount settings (unvalidated, owner only). */
  'settings.sales',
  /** Printer kind, Windows printer name and paper width. */
  'printer.configure',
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
  'catalog.manage',
  'sale.sell',
  'shift.closeAny',
  'receipt.reprintAny',
  'day.summary',
  'printer.configure',
];

export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  owner: PERMISSIONS,
  manager: MANAGER,
  cashier: ['session.own', 'secret.changeOwn', 'sale.sell'],
};

/** Permissions a cashier may use once with a manager's approval (US3). */
export const OVERRIDABLE: readonly Permission[] = ['settings.idleLock', 'audit.view'];

/**
 * The actions an approval can be asked for (US3): the command, its canonical target key
 * (data-model.md override_approval.target) and the permission the approver must hold. Later slices
 * add voids, refunds, price overrides and cash adjustments here.
 */
export const OVERRIDE_RULES: Readonly<Record<string, { target: string; permission: Permission }>> =
  {
    'settings.update': { target: 'setting:idle_lock_minutes', permission: 'settings.idleLock' },
    'audit.query': { target: 'audit', permission: 'audit.view' },
  };

/** Seconds an approval stays usable (AC-303). */
export const APPROVAL_TTL_SEC = 60;

/**
 * What an approval's request hash covers: the operation and its payload without `approvalId` (and
 * without `page` for audit.query, so one approved filter can be paged). Hashed with SHA-256 by the
 * service and the window alike.
 */
export function approvalSubject(operation: string, payload: Record<string, unknown>): string {
  const rest: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (k === 'approvalId' || v === undefined) continue;
    if (operation === 'audit.query' && k === 'page') continue;
    rest[k] = v;
  }
  return canonicalJson({ operation, payload: rest });
}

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
