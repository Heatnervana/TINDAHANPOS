// Verified snapshots (task T049; research R-3, R-10; FR-041, FR-045). `db.backup()` writes to a hidden
// `.<name>.partial` beside the destination. The copy is then checked: integrity_check = ok, no
// foreign_key_check rows, the same
// schema version, and the same row count in every table as the source had when the backup started.
// Only then is it renamed to its final name, so a final name always holds a complete, verified copy.
// The copy is switched to a rollback journal, so a snapshot is one self-contained file.
import { closeSync, fsyncSync, openSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { openStore, type Db } from './connection.ts';

/** Rows per table (SQLite's own tables excluded). */
export function tableCounts(db: Db): Record<string, number> {
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all() as Array<{ name: string }>;
  const counts: Record<string, number> = {};
  for (const { name } of tables) {
    counts[name] = (db.prepare(`SELECT count(*) AS n FROM "${name}"`).get() as { n: number }).n;
  }
  return counts;
}

export interface SnapshotResult {
  path: string;
  sizeBytes: number;
  /** Rows per table, equal in the source and the copy. */
  counts: Record<string, number>;
}

export class SnapshotError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SnapshotError';
  }
}

export const partialPathOf = (dest: string) =>
  path.join(path.dirname(dest), `.${path.basename(dest)}.partial`);

/**
 * Checks a copy before it gets its final name: integrity_check = ok, no foreign_key_check rows, the
 * same schema version and the same rows per table as the source. Switches it to a rollback journal, so
 * it is one self-contained file. Throws an Error naming what differs.
 */
export function verifyCopy(file: string, counts: Record<string, number>, version: number): void {
  const copy = openStore(file);
  try {
    copy.pragma('journal_mode = DELETE');
    const integrity = copy.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') throw new Error(`integrity_check: ${String(integrity)}`);
    if ((copy.pragma('foreign_key_check') as unknown[]).length > 0)
      throw new Error('foreign_key_check failed');
    if (copy.pragma('user_version', { simple: true }) !== version) {
      throw new Error('schema version differs from the source');
    }
    const copied = tableCounts(copy);
    for (const [table, n] of Object.entries(counts)) {
      if (copied[table] !== n) throw new Error(`row count of ${table} differs`);
    }
  } finally {
    copy.close();
  }
}

export function removeQuietly(file: string): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try {
      rmSync(file + suffix, { force: true });
    } catch {
      // best effort: a leftover partial is removed at the next start
    }
  }
}

export function fsyncFile(file: string): void {
  const fd = openSync(file, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * Copies `source` (read-only is fine) to `dest`, verified. Nothing else may write to the source
 * meanwhile (startup runs before the store is in use). Throws SnapshotError; then nothing exists
 * under `dest` and the partial file is gone.
 */
export async function snapshotStore(source: Db, dest: string): Promise<SnapshotResult> {
  const partial = partialPathOf(dest);
  const counts = tableCounts(source);
  const version = source.pragma('user_version', { simple: true }) as number;
  try {
    await source.backup(partial);
    verifyCopy(partial, counts, version);
    fsyncFile(partial);
    renameSync(partial, dest);
    return { path: dest, sizeBytes: statSync(dest).size, counts };
  } catch (e) {
    removeQuietly(partial);
    throw new SnapshotError(`snapshot to ${path.basename(dest)} failed`, { cause: e });
  }
}
