// @tindahanpos/store-sqlite: SQLite persistence. No Electron.
export {
  AUDIT_HASHED_COLUMNS,
  AuditWriter,
  CLOCK_ANOMALY_MS,
  entryHash,
  GENESIS_HASH,
  verifyChain,
  type AuditInput,
  type AuditRow,
  type ChainCheck,
} from './audit.ts';
export { openStore, withImmediate, type Db, type OpenOptions } from './connection.ts';
export {
  checkLedger,
  migrate,
  MigrationError,
  schemaVersion,
  type MigrateOptions,
  type MigrateResult,
  type MigrationErrorCode,
} from './migrate.ts';
export { MIGRATIONS, type Migration } from './migrations.ts';
export {
  partialPathOf,
  snapshotStore,
  SnapshotError,
  tableCounts,
  type SnapshotResult,
} from './snapshot.ts';
export {
  backupNeededBytes,
  backupStore,
  BackupError,
  type BackupFailure,
  type BackupStep,
} from './backup.ts';
