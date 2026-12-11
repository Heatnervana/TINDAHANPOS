// Audit event codes (FR-030) and service → renderer events (contracts/commands.md).
export const AUDIT_EVENT_CODES = [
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
  // S2 First Sale (specs/002-first-sale/contracts/commands.md)
  'product.created',
  'product.updated',
  'shift.opened',
  'shift.closed',
  'sale.completed',
  'receipt.reprinted',
  'print.failed',
  'print.unknown',
] as const;
export type AuditEventCode = (typeof AUDIT_EVENT_CODES)[number];

export const AUDIT_RESULTS = ['ok', 'denied', 'failed', 'cancelled'] as const;
export type AuditResult = (typeof AUDIT_RESULTS)[number];

export const SERVICE_EVENTS = [
  'session.locked',
  'session.ended',
  'disk.state',
  'audit.integrityFailure',
  'job.progress',
] as const;
export type ServiceEventType = (typeof SERVICE_EVENTS)[number];

export interface ServiceEvent {
  type: ServiceEventType;
  data: Record<string, unknown>;
}
