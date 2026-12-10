// Store connection (task T016; research R-2): WAL + synchronous=FULL + foreign keys + busy timeout.
import Database from 'better-sqlite3';

export type Db = Database.Database;

export interface OpenOptions {
  /** Open without write access (startup checks, report workers). The file must exist. */
  readonly?: boolean;
}

export function openStore(file: string, options: OpenOptions = {}): Db {
  const readonly = options.readonly === true;
  const db = new Database(file, { readonly, fileMustExist: readonly });
  try {
    db.pragma('busy_timeout = 5000');
    if (!readonly) {
      const mode = db.pragma('journal_mode = WAL', { simple: true });
      if (mode !== 'wal') throw new Error(`could not enable WAL (journal_mode=${String(mode)})`);
    }
    db.pragma('synchronous = FULL');
    db.pragma('foreign_keys = ON');
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

/** Runs `fn` in a `BEGIN IMMEDIATE` transaction (the write lock is taken up front). Nested calls become savepoints. */
export function withImmediate<T>(db: Db, fn: () => T): T {
  if (db.inTransaction) return db.transaction(fn)();
  return db.transaction(fn).immediate();
}
