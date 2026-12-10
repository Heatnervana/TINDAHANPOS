// Synthetic dataset generator core (task T010; SC-002 cold start/unlock, SC-005 upgrade preservation).
// Synthetic data only (constitution). Deterministic: the same seed always yields the same rows.
// Rows follow specs/001-store-foundation/data-model.md. Two things are left to the loader, which
// arrives with Phase 2 so it can reuse production code instead of duplicating it:
//   - app_user.secret_hash: hash `syntheticSecret` with the service's scrypt helper (research R-5)
//   - audit_entry.prev_hash/hash: append through the store's chain writer (research R-7)

export const AUDIT_EVENTS = [
  'store.created',
  'training.opened',
  'training.reset',
  'auth.signin',
  'auth.signin_failed',
  'auth.locked_out',
  'session.locked',
  'session.unlocked',
  'session.ended',
  'auth.recovery_used',
  'auth.recovery_failed',
  'user.created',
  'user.updated',
  'user.activated',
  'user.deactivated',
  'user.secret_reset',
  'user.secret_changed',
  'permission.denied',
  'override.approved',
  'override.denied',
  'override.cancelled',
  'override.used',
  'settings.changed',
  'schema.upgraded',
  'schema.upgrade_failed',
  'integrity.ok',
  'integrity.failed',
  'audit.chain_failed',
  'audit.exported',
  'backup.created',
  'backup.failed',
  'diag.bundle_exported',
  'recovery_mode.entered',
  'clock.anomaly',
  'service.restarted',
  'auth.signout',
  'auth.recovery_reissued',
  'training.deleted',
  'register.updated',
] as const;
export type AuditEvent = (typeof AUDIT_EVENTS)[number];

export type Role = 'owner' | 'manager' | 'cashier';

export interface SyntheticUser {
  user_id: string;
  username: string;
  display_name: string;
  role: Role;
  secret_kind: 'password' | 'pin';
  syntheticSecret: string;
  active: 1;
  failed_count: 0;
  locked_until_utc: null;
  created_utc: string;
  updated_utc: string;
}

export interface SyntheticAuditRow {
  seq: number;
  entry_id: string;
  at_utc: string;
  business_time: string;
  clock_anomaly: 0 | 1;
  actor_user_id: string | null;
  approver_user_id: string | null;
  event: AuditEvent;
  target: string | null;
  reason: string | null;
  result: 'ok' | 'denied' | 'failed' | 'cancelled';
  op_id: string | null;
  detail_json: string;
}

export interface DatasetOptions {
  seed: number;
  auditEntries: number;
  /** Last day of history (UTC). History covers the preceding 365 days. */
  endUtc: string;
}

/** mulberry32: small, fast, deterministic PRNG. Not for security. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic UUID-shaped id (version 7 layout, derived from time and PRNG). */
function syntheticUuid(ms: number, rand: () => number): string {
  const hex = (n: number, width: number) => Math.floor(n).toString(16).padStart(width, '0');
  const time = hex(ms, 12);
  const r = () => hex(rand() * 0x10000, 4);
  return `${time.slice(0, 8)}-${time.slice(8, 12)}-7${r().slice(1)}-${hex(8 + rand() * 4, 1)}${r().slice(1)}-${r()}${r()}${r()}`;
}

/** Asia/Manila is UTC+08:00 all year (no daylight saving). */
export function manilaTime(ms: number): string {
  return new Date(ms + 8 * 3600_000).toISOString().replace('Z', '+08:00');
}

const HOUR = 3600_000;
const DAY = 24 * HOUR;

export function generateUsers(opts: DatasetOptions): SyntheticUser[] {
  const rand = prng(opts.seed);
  const created = Date.parse(opts.endUtc) - 365 * DAY;
  const users: SyntheticUser[] = [];
  const add = (role: Role, n: number, label: string) => {
    for (let i = 1; i <= n; i++) {
      const num = String(i).padStart(2, '0');
      const ms = created + users.length * 60_000;
      users.push({
        user_id: syntheticUuid(ms, rand),
        username: `${role}${num}`,
        display_name: `${label} ${num}`,
        role,
        secret_kind: role === 'cashier' ? 'pin' : 'password',
        syntheticSecret: role === 'cashier' ? `${1000 + users.length}` : `synthetic-${role}-${num}`,
        active: 1,
        failed_count: 0,
        locked_until_utc: null,
        created_utc: new Date(ms).toISOString(),
        updated_utc: new Date(ms).toISOString(),
      });
    }
  };
  add('owner', 1, 'Sample Owner');
  add('manager', 2, 'Sample Manager');
  add('cashier', 12, 'Sample Cashier');
  return users;
}

// Rough event mix of a year of S1 activity (sign-ins, locks and denials dominate).
const MIX: Array<[AuditEvent, number]> = [
  ['auth.signin', 30],
  ['session.locked', 18],
  ['session.unlocked', 18],
  ['auth.signout', 12],
  ['session.ended', 6],
  ['auth.signin_failed', 5],
  ['permission.denied', 3],
  ['override.approved', 2],
  ['override.used', 2],
  ['override.denied', 0.5],
  ['override.cancelled', 0.5],
  ['settings.changed', 0.5],
  ['backup.created', 1],
  ['integrity.ok', 1],
  ['user.updated', 0.3],
  ['user.secret_reset', 0.2],
  ['auth.locked_out', 0.1],
  ['service.restarted', 0.1],
  ['audit.exported', 0.05],
  ['clock.anomaly', 0.02],
];
const MIX_TOTAL = MIX.reduce((s, [, w]) => s + w, 0);

function pickEvent(r: number): AuditEvent {
  let x = r * MIX_TOTAL;
  for (const [event, w] of MIX) {
    if ((x -= w) < 0) return event;
  }
  return 'auth.signin';
}

const RESULT: Partial<Record<AuditEvent, SyntheticAuditRow['result']>> = {
  'auth.signin_failed': 'failed',
  'auth.locked_out': 'denied',
  'permission.denied': 'denied',
  'override.denied': 'denied',
  'override.cancelled': 'cancelled',
};

export function* generateAudit(
  opts: DatasetOptions,
  users: SyntheticUser[],
): Generator<SyntheticAuditRow> {
  const rand = prng(opts.seed ^ 0x9e3779b9);
  const end = Date.parse(opts.endUtc);
  const start = end - 365 * DAY;
  const step = (end - start) / Math.max(1, opts.auditEntries);
  const owner = users.find((u) => u.role === 'owner');
  const approvers = users.filter((u) => u.role !== 'cashier');
  if (!owner || approvers.length === 0) throw new Error('dataset needs an owner');

  for (let seq = 1; seq <= opts.auditEntries; seq++) {
    const at = Math.floor(start + (seq - 1) * step + rand() * step * 0.5);
    const event: AuditEvent = seq === 1 ? 'store.created' : pickEvent(rand());
    const actor = seq === 1 ? owner : (users[Math.floor(rand() * users.length)] ?? owner);
    const system =
      event === 'integrity.ok' ||
      event === 'backup.created' ||
      event === 'service.restarted' ||
      event === 'clock.anomaly';
    const needsApprover = event.startsWith('override.') && event !== 'override.cancelled';
    const approver = needsApprover
      ? (approvers[Math.floor(rand() * approvers.length)] ?? owner)
      : null;
    const writes = !(
      event.startsWith('session.') ||
      event === 'auth.signin_failed' ||
      event === 'permission.denied'
    );
    yield {
      seq,
      entry_id: syntheticUuid(at, rand),
      at_utc: new Date(at).toISOString(),
      business_time: manilaTime(at),
      clock_anomaly: event === 'clock.anomaly' ? 1 : 0,
      actor_user_id: system ? null : actor.user_id,
      approver_user_id: approver ? approver.user_id : null,
      event,
      target: event.startsWith('user.')
        ? (users[Math.floor(rand() * users.length)] ?? owner).user_id
        : null,
      reason: needsApprover ? 'Synthetic override reason' : null,
      result: RESULT[event] ?? 'ok',
      op_id: writes && !system ? syntheticUuid(at, rand) : null,
      detail_json:
        event === 'settings.changed'
          ? '{"before":{"idleLockMinutes":5},"after":{"idleLockMinutes":10}}'
          : '{}',
    };
  }
}
