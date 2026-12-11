// Store startup sequence (tasks T048, T049; architecture §6.2; spec US6, FR-040–FR-045).
//
//   store file present → folder and file writable → open READ-ONLY → quick_check → migration ledger
//   (newer than this app → refused; changed checksum → recovery; version 0 → not a store) → store
//   identity (store_meta kind and store id) → audit chain check
//   → if migrations are pending: free space for the snapshot and the margins (disk.ts) →
//     integrity_check + foreign_key_check → verified snapshot → migrate, recording the snapshot
//     (schema_migration.snapshot_path, backup_record) and the `schema.upgraded` audit entry in the
//     same transaction → prune snapshots (never the one just taken)
//   → open read-write.
//
// Every check runs on a read-only connection, so an outcome decided before the migration leaves the
// store file and its WAL byte-identical (AC-604). A failed migration rolls back: the data stays at
// the old version (AC-602), though closing may merge a WAL left by the last run into the file
// (review 11). A damaged store is never repaired or replaced here: recovery mode points the owner at
// a backup (restore is US5).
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
import { upgradeNeededBytes } from './jobs/disk.ts';

/** Snapshots kept per store after a successful upgrade (FR-045). The newest is never deleted. */
export const KEEP_SNAPSHOTS = 3;

export type ProblemReason =
  | 'storeMissing'
  | 'configUnreadable'
  | 'busy'
  | 'diskFull'
  | 'unwritable'
  | 'unreadable'
  | 'integrity'
  | 'checksum'
  | 'newerSchema'
  | 'storeMismatch'
  | 'diskSpace'
  | 'snapshot'
  | 'migration'
  | 'startFailed';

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
  /** The store id machine.json names: a store with another id is not opened (review 7). */
  expectedStoreId?: string;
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
      /** Null only when there is no schema yet; an unreadable chain is a failed check (checkChainAtStart). */
      chain: ChainCheck | null;
    }
  | {
      kind: 'recovery' | 'refused' | 'upgradeFailed';
      schemaVersion: number | null;
      problem: StartProblem;
      /** What failed, for the log and machine-audit.log only (review 10). */
      error?: StartError;
    };

export interface StartError {
  name: string;
  code?: string;
  /** The innermost cause (migrate and snapshotStore wrap the SQLite error). */
  cause?: { name: string; code?: string };
}

type Failed = Extract<StartOutcome, { kind: 'recovery' | 'refused' | 'upgradeFailed' }>;

const SNAPSHOT_NAME = /^pre-migration-(\d+)-(\d+)-(\d{8}T\d{6}Z)\.db$/;

function nameAndCode(e: unknown): { name: string; code?: string } {
  const named = (e as { name?: unknown } | null)?.name;
  const name = typeof named === 'string' ? named : typeof e;
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? { name, code } : { name };
}

/** The innermost `cause` of a wrapped error, or undefined when it is not wrapped. */
function rootCause(e: unknown): unknown {
  let cause = (e as { cause?: unknown } | null)?.cause;
  if (cause === undefined) return undefined;
  for (let depth = 0; depth < 8; depth++) {
    const next = (cause as { cause?: unknown } | null)?.cause;
    if (next === undefined) break;
    cause = next;
  }
  return cause;
}

/**
 * The error's name and (SQLite, file system or migration) code, and those of its root cause, never
 * a message (review 10). Also takes a plain `{ name }` tag such as `NotAStore`.
 */
export function errorOf(e: unknown): StartError {
  const cause = rootCause(e);
  return { ...nameAndCode(e), ...(cause === undefined ? {} : { cause: nameAndCode(cause) }) };
}

const fail = (
  kind: Failed['kind'],
  schemaVersion: number | null,
  problem: StartProblem,
  error?: unknown,
): Failed => ({
  kind,
  schemaVersion,
  problem,
  ...(error === undefined ? {} : { error: errorOf(error) }),
});

const sqliteCode = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : '';
};

/**
 * Another program holds the file (review 4): retryable, not damage. SQLite reports BUSY or LOCKED
 * (with extended codes); Windows reports a sharing violation as EBUSY.
 */
export function isBusy(e: unknown): boolean {
  const code = sqliteCode(e);
  return /^SQLITE_(BUSY|LOCKED)(_|$)/.test(code) || code === 'EBUSY';
}

/**
 * What a SQLite or file-system error says about the store or the disk, or null when it says
 * nothing (an app fault). Used where an error can come from either (review follow-up).
 */
export function storeReasonFor(e: unknown): ProblemReason | null {
  const code = sqliteCode(e);
  if (isBusy(e)) return 'busy';
  if (/^SQLITE_FULL/.test(code) || code === 'ENOSPC') return 'diskFull';
  if (/^SQLITE_CORRUPT/.test(code)) return 'integrity';
  if (/^SQLITE_(READONLY|CANTOPEN|PERM|AUTH)/.test(code) || /^(EACCES|EPERM|EROFS)$/.test(code))
    return 'unwritable';
  if (/^SQLITE_(IOERR|NOTADB)/.test(code) || code === 'EIO') return 'unreadable';
  return null;
}

/** Lets the service answer app.status (`starting`) between the long, synchronous steps. */
const yieldToRequests = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Whether this Windows user may create files in the store folder and write the store file. */
function writable(file: string): { ok: true } | { ok: false; busy: boolean; error: unknown } {
  const probe = path.join(path.dirname(file), `.write-probe-${process.pid}-${newUuidV7()}`);
  try {
    closeSync(openSync(probe, 'wx'));
    rmSync(probe);
    closeSync(openSync(file, 'r+')); // opening for writing changes nothing
    return { ok: true };
  } catch (e) {
    try {
      rmSync(probe, { force: true });
    } catch {
      // the probe could not be created, so there is nothing to remove
    }
    return { ok: false, busy: isBusy(e), error: e };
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

interface SnapshotName {
  name: string;
  from: number;
  to: number;
  at: string;
}

function snapshotsIn(dir: string): SnapshotName[] {
  const found: SnapshotName[] = [];
  for (const name of readdirSync(dir)) {
    const m = SNAPSHOT_NAME.exec(name);
    if (m) found.push({ name, from: Number(m[1]), to: Number(m[2]), at: m[3] ?? '' });
  }
  return found;
}

/**
 * Keeps the `keep` newest pre-migration snapshots in `dir` (at least one) and returns the names it
 * removed. Newest means the latest upgrade: by version first, then by time, so a PC clock that went
 * back cannot make the newest copy look oldest (review 1). `protect` (the snapshot just taken) is
 * never removed. Other files are left alone.
 */
export function pruneSnapshots(dir: string, keep = KEEP_SNAPSHOTS, protect?: string): string[] {
  const snaps = snapshotsIn(dir).sort(
    (a, b) =>
      a.to - b.to || a.from - b.from || a.at.localeCompare(b.at) || a.name.localeCompare(b.name),
  );
  const remove = snaps
    .slice(0, Math.max(0, snaps.length - Math.max(1, keep)))
    .map((s) => s.name)
    .filter((name) => name !== protect);
  for (const name of remove) rmSync(path.join(dir, name));
  return remove;
}

/**
 * Removes snapshots taken from this same version that no backup_record names: copies from earlier
 * upgrade attempts that failed or were cut off, whatever version they aimed at (review 2). The copy
 * just taken holds the store as it is now, so it replaces them. A recorded snapshot is never removed,
 * and when the records cannot be read nothing is.
 */
function removeUnrecordedAttempts(ro: Db, dir: string, keep: string, range: Range): void {
  let recorded: Set<string>;
  try {
    const rows = ro
      .prepare("SELECT path FROM backup_record WHERE kind = 'pre_migration'")
      .all() as Array<{ path: string }>;
    recorded = new Set(rows.map((r) => path.basename(r.path)));
  } catch {
    return;
  }
  for (const s of snapshotsIn(dir)) {
    if (s.from !== range.fromVersion) continue;
    if (s.name === keep || recorded.has(s.name)) continue;
    try {
      rmSync(path.join(dir, s.name));
    } catch {
      // tried again at the next attempt
    }
  }
}

interface Range {
  fromVersion: number;
  toVersion: number;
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
    const code = sqliteCode(e);
    const reason: ProblemReason = isBusy(e)
      ? 'busy'
      : /^SQLITE_CORRUPT/.test(code)
        ? 'integrity'
        : 'unreadable';
    return { failed: fail('recovery', null, { reason, storeFile: file }, e) };
  }
}

function openWritable(file: string, version: number): { db: Db } | { failed: Failed } {
  try {
    return { db: openStore(file) };
  } catch (e) {
    const reason: ProblemReason = isBusy(e) ? 'busy' : 'unwritable';
    return { failed: fail('recovery', version, { reason, storeFile: file }, e) };
  }
}

/** store_meta names one store of this kind, and the store machine.json expects (review 7). */
function checkIdentity(
  ro: Db,
  file: string,
  version: number,
  options: StartOptions,
): Failed | null {
  let rows: Array<{ store_id: string; kind: string }>;
  try {
    rows = ro.prepare('SELECT store_id, kind FROM store_meta').all() as typeof rows;
  } catch (e) {
    return fail(
      'recovery',
      version,
      { reason: isBusy(e) ? 'busy' : 'storeMismatch', storeFile: file },
      e,
    );
  }
  const meta = rows.length === 1 ? rows[0] : undefined;
  const matches =
    meta !== undefined &&
    meta.kind === options.kind &&
    (options.expectedStoreId === undefined || meta.store_id === options.expectedStoreId);
  if (matches) return null;
  return fail(
    'recovery',
    version,
    { reason: 'storeMismatch', storeFile: file },
    {
      name: 'StoreMetaMismatch',
    },
  );
}

export async function startStore(file: string, options: StartOptions): Promise<StartOutcome> {
  const migrations = options.migrations ?? MIGRATIONS;
  if (!existsSync(file)) {
    return fail('recovery', null, { reason: 'storeMissing', storeFile: file });
  }
  const access = writable(file);
  if (!access.ok) {
    return fail(
      'recovery',
      null,
      { reason: access.busy ? 'busy' : 'unwritable', storeFile: file },
      access.error,
    );
  }

  await yieldToRequests();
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
    // The app's own migration list is wrong: an app fault, not the store's (review 16).
    if (e instanceof MigrationError && e.code === 'BAD_MIGRATION_LIST') throw e;
    if (e instanceof MigrationError && e.code === 'DOWNGRADE_REFUSED') {
      return fail(
        'refused',
        version,
        {
          reason: 'newerSchema',
          storeFile: file,
          ...(version === null ? {} : { fromVersion: version }),
          toVersion: migrations.length,
        },
        e,
      );
    }
    const reason: ProblemReason =
      e instanceof MigrationError && e.code === 'CHECKSUM_MISMATCH'
        ? 'checksum'
        : isBusy(e)
          ? 'busy'
          : 'unreadable'; // LEDGER_MISSING: a SQLite file, but not a store
    return fail('recovery', version, { reason, storeFile: file }, e);
  }

  // Every real store is created at version 1 or later: version 0 is an empty or foreign file, never
  // migrated into a store (review 8).
  const notAStore =
    options.kind === 'real' && current === 0
      ? fail('recovery', 0, { reason: 'unreadable', storeFile: file }, { name: 'NotAStore' })
      : null;
  const mismatch = notAStore ?? (current > 0 ? checkIdentity(ro, file, current, options) : null);
  if (mismatch) {
    ro.close();
    return mismatch;
  }

  let chain: ChainCheck | null = null;
  if (current > 0) {
    await yieldToRequests();
    chain = checkChainAtStart(ro);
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
  await yieldToRequests();

  const rw = openWritable(file, current);
  if ('failed' in rw)
    return snapshotPath ? withSnapshot(rw.failed, snapshotPath, range) : rw.failed;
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
  } catch (e) {
    db.close();
    const withCopy = { storeFile: file, ...(snapshotPath ? { snapshotPath } : {}), ...range };
    // A lock, a full disk or a file fault met by the migration is the store's or the disk's
    // problem, not a failed upgrade: nothing was changed, and fixing that cause lets it run.
    const reason = storeReasonFor(rootCause(e) ?? e);
    if (reason) return fail('recovery', current, { reason, ...withCopy }, e);
    return fail('upgradeFailed', current, { reason: 'migration', ...withCopy }, e);
  }
  options.onStep?.('committed');
  if (snapshotPath) {
    try {
      pruneSnapshots(path.dirname(snapshotPath), KEEP_SNAPSHOTS, path.basename(snapshotPath));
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

/** The store could not be opened for the upgrade after its snapshot: the screen names the copy. */
function withSnapshot(failed: Failed, snapshotPath: string, range: Range): Failed {
  return { ...failed, problem: { ...failed.problem, snapshotPath, ...range } };
}

async function prepareSnapshot(
  ro: Db,
  file: string,
  range: Range,
  options: StartOptions,
): Promise<{ path: string; counts: Record<string, number> } | { failed: Failed }> {
  const needed = upgradeNeededBytes(fileSize(file));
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
  await yieldToRequests();
  try {
    const integrity = ro.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok' || (ro.pragma('foreign_key_check') as unknown[]).length > 0) {
      return {
        failed: fail('recovery', range.fromVersion, { reason: 'integrity', storeFile: file }),
      };
    }
  } catch (e) {
    const reason: ProblemReason = storeReasonFor(e) ?? 'integrity';
    return { failed: fail('recovery', range.fromVersion, { reason, storeFile: file }, e) };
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
    removeUnrecordedAttempts(ro, dir, path.basename(dest), range);
    return { path: dest, counts: snap.counts };
  } catch (e) {
    return {
      failed: fail(
        'upgradeFailed',
        range.fromVersion,
        { reason: 'snapshot', storeFile: file, ...range },
        e,
      ),
    };
  }
}

function recordUpgrade(
  db: Db,
  options: StartOptions,
  range: Range,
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

/**
 * The audit chain check at start (AC-403). A chain that cannot be read is reported as failed from
 * its first entry: the owner is warned and the store still opens (T071 review: a throw used to count
 * as a pass).
 */
export function checkChainAtStart(db: Db): ChainCheck {
  try {
    return verifyChain(db);
  } catch {
    return { ok: false, lastSeq: 0, firstBadSeq: 1 };
  }
}
