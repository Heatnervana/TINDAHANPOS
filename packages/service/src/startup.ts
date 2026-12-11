// Store startup sequence (tasks T048, T049; architecture §6.2; spec US6, FR-040–FR-045).
//
//   store file present → folder and file writable → open READ-ONLY → quick_check → migration ledger
//   (newer than this app → refused; changed checksum → recovery) → audit chain check
//   → if migrations are pending: free space ≥ 2.2 × store → integrity_check + foreign_key_check
//     → verified snapshot → migrate, recording the snapshot (schema_migration.snapshot_path,
//     backup_record) and the `schema.upgraded` audit entry in the same transaction → prune snapshots
//   → open read-write.
//
// Nothing before the migration transaction writes to the store file, so every outcome other than
// `ready` leaves it byte-identical (AC-602, AC-604). A damaged store is never repaired or replaced
// here: recovery mode points the owner at a backup (restore is US5).
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { newUuidV7 } from '@tindahanpos/contracts';
import type { Clock } from '@tindahanpos/domain';
import {
  AuditWriter,
  checkLedger,
  migrate,
  MigrationError,
  MIGRATIONS,
  openStore,
  snapshotStore,
  verifyChain,
  type ChainCheck,
  type Db,
  type Migration,
} from '@tindahanpos/store-sqlite';

/** Snapshots kept per store after a successful upgrade (FR-045). The newest is never deleted. */
export const KEEP_SNAPSHOTS = 3;

export type ProblemReason =
  | 'storeMissing'
  | 'configUnreadable'
  | 'unwritable'
  | 'unreadable'
  | 'integrity'
  | 'checksum'
  | 'newerSchema'
  | 'storeMismatch'
  | 'diskSpace'
  | 'snapshot'
  | 'migration';

export interface StartProblem {
  reason: ProblemReason;
  storeFile?: string;
  snapshotPath?: string;
  /** Bytes the owner must free before the upgrade can run. */
  freeBytesNeeded?: number;
  fromVersion?: number;
  toVersion?: number;
}

export interface StartOptions {
  kind: 'real' | 'training';
  appVersion: string;
  clock: Clock;
  /** Free bytes on the store's drive. */
  freeBytes: () => number;
  migrations?: readonly Migration[];
  /** Fault-injection hook (T044): called as each step of an upgrade is reached. */
  onStep?: (step: UpgradeStep) => void;
}

/**
 * checked: read-only checks passed, an upgrade is due · snapshot: verified snapshot under its final
 * name · migrated: inside the transaction, before COMMIT · committed · pruned: old snapshots removed.
 */
export type UpgradeStep = 'checked' | 'snapshot' | 'migrated' | 'committed' | 'pruned';

export interface Upgrade {
  fromVersion: number;
  toVersion: number;
  /** Null for a training store (disposable: no snapshot). */
  snapshotPath: string | null;
}

export type StartOutcome =
  | {
      kind: 'ready';
      db: Db;
      schemaVersion: number;
      upgraded: Upgrade | null;
      /** Null when the chain could not be read (reported, not fatal: AC-403 is US4). */
      chain: ChainCheck | null;
    }
  | {
      kind: 'recovery' | 'refused' | 'upgradeFailed';
      schemaVersion: number | null;
      problem: StartProblem;
    };

type Failed = Extract<StartOutcome, { kind: 'recovery' | 'refused' | 'upgradeFailed' }>;

const SNAPSHOT_NAME = /^pre-migration-\d+-\d+-(\d{8}T\d{6}Z)\.db$/;

const fail = (
  kind: Failed['kind'],
  schemaVersion: number | null,
  problem: StartProblem,
): Failed => ({ kind, schemaVersion, problem });

const sqliteCode = (e: unknown) => (e as { code?: unknown }).code;

/** True when this Windows user may create files in the store folder and write the store file. */
function writable(file: string): boolean {
  const probe = path.join(path.dirname(file), `.write-probe-${process.pid}-${newUuidV7()}`);
  try {
    closeSync(openSync(probe, 'wx'));
    rmSync(probe);
    closeSync(openSync(file, 'r+')); // opening for writing changes nothing
    return true;
  } catch {
    try {
      rmSync(probe, { force: true });
    } catch {
      // the probe could not be created, so there is nothing to remove
    }
    return false;
  }
}

function fileSize(file: string): number {
  let size = 0;
  for (const f of [file, `${file}-wal`]) {
    try {
      size += statSync(f).size;
    } catch {
      // no WAL file
    }
  }
  return size;
}

const stamp = (ms: number) =>
  new Date(ms)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replace(/[-:]/g, '');

/** Removes `.*.partial` files an interrupted snapshot left behind. */
function removePartials(dir: string): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    if (/^\..+\.partial(-wal|-shm|-journal)?$/.test(n)) {
      try {
        rmSync(path.join(dir, n), { force: true });
      } catch {
        // tried again at the next start
      }
    }
  }
}

/**
 * Keeps the `keep` newest pre-migration snapshots in `dir` (at least one: the newest is never
 * deleted) and returns the names it removed. Other files are left alone.
 */
export function pruneSnapshots(dir: string, keep = KEEP_SNAPSHOTS): string[] {
  const snaps = readdirSync(dir)
    .map((name) => ({ name, at: SNAPSHOT_NAME.exec(name)?.[1] }))
    .filter((s): s is { name: string; at: string } => s.at !== undefined)
    .sort((a, b) => (a.at === b.at ? a.name.localeCompare(b.name) : a.at.localeCompare(b.at)));
  const remove = snaps.slice(0, Math.max(0, snaps.length - Math.max(1, keep))).map((s) => s.name);
  for (const name of remove) rmSync(path.join(dir, name));
  return remove;
}

function readOnly(file: string): { db: Db } | { failed: Failed } {
  let db: Db | null = null;
  try {
    db = openStore(file, { readonly: true });
    const check = db.pragma('quick_check', { simple: true });
    if (check !== 'ok') {
      db.close();
      return { failed: fail('recovery', null, { reason: 'integrity', storeFile: file }) };
    }
    return { db };
  } catch (e) {
    db?.close();
    const corrupt = sqliteCode(e) === 'SQLITE_CORRUPT';
    return {
      failed: fail('recovery', null, {
        reason: corrupt ? 'integrity' : 'unreadable',
        storeFile: file,
      }),
    };
  }
}

function openWritable(file: string, version: number): { db: Db } | { failed: Failed } {
  try {
    return { db: openStore(file) };
  } catch {
    return { failed: fail('recovery', version, { reason: 'unwritable', storeFile: file }) };
  }
}

export async function startStore(file: string, options: StartOptions): Promise<StartOutcome> {
  const migrations = options.migrations ?? MIGRATIONS;
  if (!existsSync(file)) {
    return fail('recovery', null, { reason: 'storeMissing', storeFile: file });
  }
  if (!writable(file)) return fail('recovery', null, { reason: 'unwritable', storeFile: file });

  const opened = readOnly(file);
  if ('failed' in opened) return opened.failed;
  const ro = opened.db;
  let current: number;
  let latest: number;
  try {
    ({ current, latest } = checkLedger(ro, migrations));
  } catch (e) {
    const version = safeVersion(ro);
    ro.close();
    if (e instanceof MigrationError && e.code === 'DOWNGRADE_REFUSED') {
      return fail('refused', version, {
        reason: 'newerSchema',
        storeFile: file,
        ...(version === null ? {} : { fromVersion: version }),
        toVersion: migrations.length,
      });
    }
    return fail('recovery', version, { reason: 'checksum', storeFile: file });
  }

  let chain: ChainCheck | null = null;
  if (current > 0) {
    try {
      chain = verifyChain(ro);
    } catch {
      chain = null;
    }
  }

  if (current === latest) {
    ro.close();
    const rw = openWritable(file, current);
    if ('failed' in rw) return rw.failed;
    return { kind: 'ready', db: rw.db, schemaVersion: current, upgraded: null, chain };
  }

  const range = { fromVersion: current, toVersion: latest };
  options.onStep?.('checked');
  let snapshotPath: string | null = null;
  let counts: Record<string, number> = {};
  if (options.kind === 'real') {
    const prepared = await prepareSnapshot(ro, file, range, options);
    if ('failed' in prepared) {
      ro.close();
      return prepared.failed;
    }
    snapshotPath = prepared.path;
    counts = prepared.counts;
    options.onStep?.('snapshot');
  }
  ro.close();

  const rw = openWritable(file, current);
  if ('failed' in rw) return rw.failed;
  const db = rw.db;
  try {
    migrate(db, {
      appVersion: options.appVersion,
      migrations,
      ...(snapshotPath ? { snapshotPath } : {}),
      nowUtc: () => new Date(options.clock.nowMs()).toISOString(),
      inTransaction: (tx) => {
        recordUpgrade(tx, options, range, snapshotPath, counts);
        options.onStep?.('migrated');
      },
    });
  } catch {
    db.close();
    return fail('upgradeFailed', current, {
      reason: 'migration',
      storeFile: file,
      ...(snapshotPath ? { snapshotPath } : {}),
      ...range,
    });
  }
  options.onStep?.('committed');
  if (snapshotPath) {
    try {
      pruneSnapshots(path.dirname(snapshotPath));
    } catch {
      // an old snapshot left over is harmless; tried again after the next upgrade
    }
  }
  options.onStep?.('pruned');
  return {
    kind: 'ready',
    db,
    schemaVersion: latest,
    upgraded: { ...range, snapshotPath },
    chain,
  };
}

async function prepareSnapshot(
  ro: Db,
  file: string,
  range: { fromVersion: number; toVersion: number },
  options: StartOptions,
): Promise<{ path: string; counts: Record<string, number> } | { failed: Failed }> {
  const size = fileSize(file);
  const needed = Math.ceil((size * 22) / 10);
  let free: number;
  try {
    free = options.freeBytes();
  } catch {
    free = 0;
  }
  if (free < needed) {
    return {
      failed: fail('upgradeFailed', range.fromVersion, {
        reason: 'diskSpace',
        storeFile: file,
        freeBytesNeeded: needed - free,
        ...range,
      }),
    };
  }
  // A full check before any change (research: integrity_check + foreign_key_check before migrating).
  try {
    const integrity = ro.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok' || (ro.pragma('foreign_key_check') as unknown[]).length > 0) {
      return {
        failed: fail('recovery', range.fromVersion, { reason: 'integrity', storeFile: file }),
      };
    }
  } catch {
    return {
      failed: fail('recovery', range.fromVersion, { reason: 'integrity', storeFile: file }),
    };
  }
  const dir = path.join(path.dirname(file), 'snapshots');
  const dest = path.join(
    dir,
    `pre-migration-${range.fromVersion}-${range.toVersion}-${stamp(options.clock.nowMs())}.db`,
  );
  try {
    mkdirSync(dir, { recursive: true });
    removePartials(dir);
    const snap = await snapshotStore(ro, dest);
    return { path: dest, counts: snap.counts };
  } catch {
    return {
      failed: fail('upgradeFailed', range.fromVersion, {
        reason: 'snapshot',
        storeFile: file,
        ...range,
      }),
    };
  }
}

function recordUpgrade(
  db: Db,
  options: StartOptions,
  range: { fromVersion: number; toVersion: number },
  snapshotPath: string | null,
  counts: Record<string, number>,
): void {
  const at = new Date(options.clock.nowMs()).toISOString();
  if (snapshotPath) {
    db.prepare(
      `INSERT INTO backup_record (backup_id, kind, path, size_bytes, verified, detail_json, created_utc)
       VALUES (?, 'pre_migration', ?, ?, 1, ?, ?)`,
    ).run(
      newUuidV7(options.clock.nowMs()),
      snapshotPath,
      statSync(snapshotPath).size,
      JSON.stringify({ ...range, counts }),
      at,
    );
  }
  new AuditWriter(db, options.clock).append({
    event: 'schema.upgraded',
    result: 'ok',
    detail: {
      ...range,
      appVersion: options.appVersion,
      snapshotPath,
    },
  });
}

function safeVersion(db: Db): number | null {
  try {
    return db.pragma('user_version', { simple: true }) as number;
  } catch {
    return null;
  }
}
