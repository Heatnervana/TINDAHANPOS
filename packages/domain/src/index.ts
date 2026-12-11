// @tindahanpos/domain: pure rules shared by the service and (later) the LAN host. No I/O, no Electron.
export { canonicalJson, type JsonValue } from './canonical.ts';
export { systemClock } from './system-clock.ts';
export { MANILA_OFFSET_MS, manilaBusinessDate, manilaBusinessTime, type Clock } from './time.ts';
export { createHeartbeat, type Heartbeat } from './heartbeat.ts';
export {
  can,
  APPROVAL_TTL_SEC,
  approvalSubject,
  OVERRIDABLE,
  OVERRIDE_RULES,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  secretIssue,
  secretKindOf,
  type Permission,
  type Role,
} from './permissions.ts';
export { exportFileName, TRAINING_FILE_PREFIX, type StoreKind } from './files.ts';
