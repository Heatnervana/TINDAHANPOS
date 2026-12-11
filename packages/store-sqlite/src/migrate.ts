// Migration runner (task T018; research R-3, FR-041, FR-042).
// - Refuses a database newer than this app (downgrade).
// - Verifies the checksum of every migration already applied.
// - Applies all pending migrations in ONE transaction: a failure leaves the previous version intact.
// - Calls `beforeApply` first, so a verified snapshot can be taken (T049).
// - Records the snapshot path and runs the caller's writes (backup_record, audit) in the same
//   transaction, so a failed upgrade leaves the file exactly as it was (AC-602).
import type { Db } from './connection.ts';
import { MIGRATIONS, type Migration } from './migrations.ts';

export type MigrationErrorCode =
  | 'DOWNGRADE_REFUSED'
  | 'CHECKSUM_MISMATCH'
  | 'MIGRATION_FAILED'
  | 'BAD_MIGRATION_LIST'
  | 'LEDGER_MISSING';

export class MigrationError extends Error {
  readonly code: MigrationErrorCode;
  constructor(code: MigrationErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'MigrationError';
    this.code = code;
  }
}

export interface MigrateOptions {
  appVersion: string;
  migrations?: readonly Migration[];
  /** Called once, before any pending migration runs. Throwing aborts with nothing applied. */
  beforeApply?: (fromVersion: number, toVersion: number) => void;
  /** The verified pre-migration snapshot, stored with each migration applied now. */
  snapshotPath?: string;
  /** Runs inside the upgrade transaction after the migrations. Throwing rolls everything back. */
  inTransaction?: (db: Db, range: { fromVersion: number; toVersion: number }) => void;
  nowUtc?: () => string;
}

export interface MigrateResult {
  fromVersion: number;
  toVersion: number;
  applied: string[];
}

export function schemaVersion(db: Db): number {
  return db.pragma('user_version', { simple: true }) as number;
}

/**
 * Checks, without writing, that this app may open the store: not newer than the app, and every
 * applied migration unchanged. Works on a read-only connection. Returns the pending range.
 */
export function checkLedger(
  db: Db,
  migrations: readonly Migration[] = MIGRATIONS,
): { current: number; latest: number } {
  migrations.forEach((m, i) => {
    if (m.version !== i + 1)
      throw new MigrationError(
        'BAD_MIGRATION_LIST',
        `migration ${m.name} must be version ${i + 1}`,
      );
  });

  const current = schemaVersion(db);
  const latest = migrations.length;
  if (current > latest) {
    throw new MigrationError(
      'DOWNGRADE_REFUSED',
      `database schema ${current} is newer than this app (${latest})`,
    );
  }

  if (current > 0) {
    let rows: Array<{ version: number; checksum: string }>;
    try {
      rows = db.prepare('SELECT version, checksum FROM schema_migration').all() as typeof rows;
    } catch (e) {
      throw new MigrationError(
        'LEDGER_MISSING',
        `schema ${current} has no readable migration ledger`,
        { cause: e },
      );
    }
    const ledger = new Map(rows.map((r) => [r.version, r.checksum]));
    for (const m of migrations.slice(0, current)) {
      const recorded = ledger.get(m.version);
      if (recorded !== m.checksum) {
        throw new MigrationError(
          'CHECKSUM_MISMATCH',
          `checksum mismatch for applied migration ${m.name}`,
        );
      }
    }
  }
  return { current, latest };
}

export function migrate(db: Db, options: MigrateOptions): MigrateResult {
  const migrations = options.migrations ?? MIGRATIONS;
  const nowUtc = options.nowUtc ?? (() => new Date().toISOString());
  const { current, latest } = checkLedger(db, migrations);

  const pending = migrations.slice(current);
  if (pending.length === 0) return { fromVersion: current, toVersion: current, applied: [] };

  options.beforeApply?.(current, latest);

  try {
    db.transaction(() => {
      const applied = nowUtc();
      for (const m of pending) {
        db.exec(m.sql);
        db.prepare(
          'INSERT INTO schema_migration (version, name, checksum, applied_utc, app_version, snapshot_path) VALUES (?, ?, ?, ?, ?, ?)',
        ).run(
          m.version,
          m.name,
          m.checksum,
          applied,
          options.appVersion,
          options.snapshotPath ?? null,
        );
      }
      db.pragma(`user_version = ${latest}`);
      options.inTransaction?.(db, { fromVersion: current, toVersion: latest });
    }).immediate();
  } catch (e) {
    throw new MigrationError(
      'MIGRATION_FAILED',
      `migration to version ${latest} failed and was rolled back`,
      { cause: e },
    );
  }
  return { fromVersion: current, toVersion: latest, applied: pending.map((m) => m.name) };
}
