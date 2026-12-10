// @tindahanpos/store-sqlite: SQLite persistence. No Electron.
export {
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
  migrate,
  MigrationError,
  schemaVersion,
  type MigrateOptions,
  type MigrateResult,
  type MigrationErrorCode,
} from './migrate.ts';
export { MIGRATIONS, type Migration } from './migrations.ts';
