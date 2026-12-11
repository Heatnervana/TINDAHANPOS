// T062 / US7: "Back up now" (AC-701, AC-702; research R-10). `VACUUM INTO` writes the whole store as it
// is at one moment, in one statement, to a hidden `.<name>.partial` in the chosen folder; the copy is
// verified like a pre-migration snapshot (snapshot.ts verifyCopy), flushed, then renamed to its final
// name. A final name therefore always holds a complete, verified copy, and an existing file is never
// replaced. The statement runs on the service's connection and blocks it while it runs, so no write
// can land half-way (the store has one writer). It cannot run inside a transaction.
import { existsSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Db } from './connection.ts';
import {
  fsyncFile,
  partialPathOf,
  removeQuietly,
  tableCounts,
  verifyCopy,
  type SnapshotResult,
} from './snapshot.ts';

export type BackupFailure = 'unwritable' | 'full' | 'exists' | 'verify';

export class BackupError extends Error {
  readonly kind: BackupFailure;
  constructor(kind: BackupFailure, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'BackupError';
    this.kind = kind;
  }
}

/** Room for the copy, its journal while it is checked, and the file system's own needs. */
export function backupNeededBytes(source: Db): number {
  const pages = source.pragma('page_count', { simple: true }) as number;
  const size = source.pragma('page_size', { simple: true }) as number;
  const bytes = pages * size;
  return Math.ceil(bytes * 1.2) + 10 * 1024 * 1024;
}

const sqliteCode = (e: unknown): string =>
  String(
    (e as { code?: unknown } | null)?.code ??
      (e as { cause?: { code?: unknown } })?.cause?.code ??
      '',
  );

function failureOf(e: unknown): BackupFailure {
  const code = sqliteCode(e);
  if (/FULL|ENOSPC/.test(code)) return 'full';
  return 'unwritable';
}

/**
 * Backs `source` up to `dest`. `freeBytes` is the free space in the destination's folder (the caller
 * measures it). Throws BackupError: unwritable (no such folder, not a folder, cannot write), full,
 * exists (a file already has that name) or verify (the copy differs from the store).
 */
export type BackupStep = 'copied' | 'verified' | 'renamed';

export function backupStore(
  source: Db,
  dest: string,
  options: {
    freeBytes: number;
    /** Test hook for the fault harness (T061): called as each step completes. */
    onStep?: (step: BackupStep) => void;
  },
): SnapshotResult {
  const dir = path.dirname(dest);
  let isDir: boolean;
  try {
    isDir = statSync(dir).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) throw new BackupError('unwritable', 'The folder does not exist or cannot be reached');
  if (existsSync(dest))
    throw new BackupError('exists', 'A file with this name already exists there');
  if (options.freeBytes < backupNeededBytes(source)) {
    throw new BackupError('full', 'There is not enough free space in that folder');
  }

  const partial = partialPathOf(dest);
  removeQuietly(partial); // a leftover of an interrupted backup
  const counts = tableCounts(source);
  const version = source.pragma('user_version', { simple: true }) as number;
  try {
    source.prepare('VACUUM INTO ?').run(partial);
    options.onStep?.('copied');
  } catch (e) {
    removeQuietly(partial);
    throw new BackupError(failureOf(e), 'The backup could not be written there', { cause: e });
  }
  try {
    verifyCopy(partial, counts, version);
    fsyncFile(partial);
    options.onStep?.('verified');
  } catch (e) {
    removeQuietly(partial);
    const kind =
      failureOf(e) === 'full'
        ? 'full'
        : e instanceof Error && /integrity|differs|foreign/.test(e.message)
          ? 'verify'
          : 'unwritable';
    throw new BackupError(kind, 'The backup could not be checked', { cause: e });
  }
  if (existsSync(dest)) {
    removeQuietly(partial);
    throw new BackupError('exists', 'A file with this name already exists there');
  }
  try {
    renameSync(partial, dest);
  } catch (e) {
    removeQuietly(partial);
    throw new BackupError('unwritable', 'The backup could not be named', { cause: e });
  }
  options.onStep?.('renamed');
  return { path: dest, sizeBytes: statSync(dest).size, counts };
}
