// T068 / US8: diagnostics and the support bundle (FR-050–FR-052, AC-801, AC-802). The summary is
// what support asks first. The bundle is one JSON file: versions, the environment, the diagnostic
// results, the last 7 days of application logs and the machine audit log. It never holds a secret, a
// hash of one, a recovery code, a session token or a business record: logs are allow-listed at
// write time (log.ts), and here every text is also cleaned of the Windows user name and profile path.
// Without an open store (recovery mode) the store file is never opened, so it cannot be written.
import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  writeSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isUuidV7 } from '@tindahanpos/contracts';
import { exportFileName, manilaBusinessDate, manilaBusinessTime } from '@tindahanpos/domain';
import { tableCounts, verifyChain, type Db } from '@tindahanpos/store-sqlite';
import type { AppStatus } from './commands/app-status.ts';

/** What the service knows about itself, from the host (or the store, in tests). */
export interface DiagEnv {
  appVersion: string;
  buildId: string;
  /** The data folder (%PROGRAMDATA%\TindahanPOS). */
  dataDir: string;
  status: () => AppStatus;
  freeBytes?: () => number;
  /** When the checks at start (quick_check and the audit chain) last passed on the real store. */
  lastStartupCheckUtc?: () => string | null;
}

export interface DiagSummary {
  appVersion: string;
  buildId: string;
  schemaVersion: number | null;
  storeId: string | null;
  dataLocation: string;
  freeBytes: number;
  lastIntegrityCheckUtc: string | null;
  lastBackupUtc: string | null;
}

const LOG_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
/** At most this much of any one log file goes into the bundle (its end). */
const MAX_FILE_BYTES = 2 * 1024 * 1024;

function freeBytesOf(dir: string): number {
  try {
    const s = statfsSync(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return 0;
  }
}

export function diagSummary(env: DiagEnv, db: Db | null): DiagSummary {
  const status = env.status();
  const one = <T>(sql: string): T | undefined => {
    try {
      return db?.prepare(sql).get() as T | undefined;
    } catch {
      return undefined;
    }
  };
  const integrity = one<{ at: string }>(
    `SELECT at_utc AS at FROM audit_entry
     WHERE event IN ('integrity.ok', 'integrity.failed', 'audit.chain_failed')
     ORDER BY seq DESC LIMIT 1`,
  );
  const backup = one<{ at: string | null }>(
    "SELECT max(created_utc) AS at FROM backup_record WHERE kind = 'manual'",
  );
  // The start checks are not audit entries; they count for the real store only.
  const atStart = status.store?.kind === 'real' ? (env.lastStartupCheckUtc?.() ?? null) : null;
  const checked = [integrity?.at ?? null, atStart].filter((t): t is string => t !== null).sort();
  // Without an open store (recovery mode) the store ID is the name of the store file's folder.
  const folder = status.problem?.storeFile
    ? path.basename(path.dirname(status.problem.storeFile))
    : null;
  return {
    appVersion: env.appVersion,
    buildId: env.buildId,
    schemaVersion: status.schemaVersion,
    storeId: status.store?.storeId ?? (folder && isUuidV7(folder) ? folder : null),
    dataLocation: env.dataDir,
    freeBytes: env.freeBytes ? env.freeBytes() : freeBytesOf(env.dataDir),
    lastIntegrityCheckUtc: checked.at(-1) ?? null,
    lastBackupUtc: backup?.at ?? null,
  };
}

// A path separator as it can appear in the bundle: `/`, or `\` escaped any number of times (a log
// line is JSON, and the bundle stores it as a JSON string again, so `\` can become `\\\\`).
const SEP = String.raw`(?:\\+|\/)`;
/** C:\Users\<anyone but Public or Default>: the folder name runs to the next separator or quote. */
const PROFILE = new RegExp(
  String.raw`[A-Za-z]:${SEP}Users${SEP}(?!(?:Public|Default)(?:[\\/"]|$)|%)[^\\/"%\r\n]+`,
  'gi',
);
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Removes what names the Windows user: the profile folder, written in any form. */
export function redactLocal(text: string): string {
  let out = text;
  const home = os.homedir();
  if (home) {
    const parts = home
      .split(/[\\/]+/)
      .filter(Boolean)
      .map(escapeRegExp);
    if (parts.length > 1) out = out.replace(new RegExp(parts.join(SEP), 'gi'), '%USERPROFILE%');
  }
  // Any other profile folder (another Windows account). A user name alone is not searched for: a
  // short one would match ordinary words.
  return out.replace(PROFILE, '%USERPROFILE%');
}

function tail(file: string): string {
  try {
    const size = statSync(file).size;
    const text = readFileSync(file, 'utf8');
    // Cleaned here too, while each path is still escaped once (review F1).
    return redactLocal(size > MAX_FILE_BYTES ? text.slice(-MAX_FILE_BYTES) : text);
  } catch {
    return '';
  }
}

/** The application logs of the last 7 Manila days, by file name. */
function recentLogs(dataDir: string, nowMs: number): Record<string, string> {
  const dir = path.join(dataDir, 'logs');
  const oldest = manilaBusinessDate(nowMs - (LOG_DAYS - 1) * DAY_MS);
  const out: Record<string, string> = {};
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of names.sort()) {
    const day = /^app-(\d{4}-\d{2}-\d{2})\.log$/.exec(name)?.[1];
    if (day ? day >= oldest : name === 'service-stderr.log') out[name] = tail(path.join(dir, name));
  }
  return out;
}

function storeChecks(db: Db | null, status: AppStatus): Record<string, unknown> {
  if (!db) {
    // Recovery mode: the store file is described, never opened.
    const file = status.problem?.storeFile;
    let sizeBytes: number | null = null;
    try {
      if (file && existsSync(file)) sizeBytes = statSync(file).size;
    } catch {
      sizeBytes = null;
    }
    return { opened: false, storeFile: file ?? null, storeFileBytes: sizeBytes };
  }
  const run = <T>(what: () => T): T | { error: string } => {
    try {
      return what();
    } catch (e) {
      return { error: (e as Error).name };
    }
  };
  return {
    opened: true,
    quickCheck: run(() => db.pragma('quick_check', { simple: true })),
    auditChain: run(() => verifyChain(db)),
    rowsPerTable: run(() => tableCounts(db)),
  };
}

export function buildBundle(env: DiagEnv, db: Db | null, nowMs: number): string {
  const status = env.status();
  const bundle = {
    format: 'tindahanpos-support-bundle',
    formatVersion: 1,
    createdUtc: new Date(nowMs).toISOString(),
    createdBusinessTime: manilaBusinessTime(nowMs),
    summary: diagSummary(env, db),
    status: {
      mode: status.mode,
      diskState: status.diskState,
      ...(status.problem ? { problem: status.problem } : {}),
      ...(status.auditIntegrity ? { auditIntegrity: status.auditIntegrity } : {}),
      storeKind: status.store?.kind ?? null,
    },
    environment: {
      platform: process.platform,
      osRelease: os.release(),
      arch: process.arch,
      node: process.versions.node,
      electron: process.versions['electron'] ?? null,
      sqlite:
        (() => {
          try {
            return (db?.prepare('SELECT sqlite_version() AS v').get() as { v: string } | undefined)
              ?.v;
          } catch {
            return null;
          }
        })() ?? null,
      cpus: os.cpus().length,
      totalMemoryBytes: os.totalmem(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    checks: storeChecks(db, status),
    logs: recentLogs(env.dataDir, nowMs),
    machineAudit: tail(path.join(env.dataDir, 'machine-audit.log')),
  };
  return redactLocal(JSON.stringify(bundle, null, 2));
}

/** tindahanpos-support-YYYYMMDD-HHmmss.json in Manila time; TRAINING-… in the training store. */
export function bundleFileName(kind: 'real' | 'training' | null, nowMs: number): string {
  const stamp = manilaBusinessTime(nowMs).slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  const base = `tindahanpos-support-${stamp}.json`;
  return kind === 'training' ? exportFileName('training', base) : base;
}

export class BundleWriteError extends Error {}

/** Writes the bundle beside a hidden partial, flushes, renames; never replaces a file. */
export function writeBundle(dir: string, name: string, text: string): string {
  let isDir: boolean;
  try {
    isDir = statSync(dir).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) throw new BundleWriteError('missing folder');
  const dest = path.join(dir, name);
  if (existsSync(dest)) throw new BundleWriteError('exists');
  const partial = path.join(dir, `.${name}.partial`);
  try {
    rmSync(partial, { force: true });
    const fd = openSync(partial, 'wx');
    try {
      writeSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (existsSync(dest)) throw new BundleWriteError('exists');
    renameSync(partial, dest);
  } catch (e) {
    rmSync(partial, { force: true });
    throw e instanceof BundleWriteError ? e : new BundleWriteError('write failed', { cause: e });
  }
  return dest;
}
