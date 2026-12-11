// Builds a complete store inside a `.pending-*` folder, then renames it into place (research R-4).
// Shared by setup (real store) and training. Power loss at any point leaves either a pending folder
// (deleted at the next start) or a complete store; never a half-written one under a final name.
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { newUuidV7 } from '@tindahanpos/contracts';
import type { Clock } from '@tindahanpos/domain';
import {
  migrate,
  openStore,
  withImmediate,
  type BackupStep,
  type Db,
} from '@tindahanpos/store-sqlite';
import { PENDING_PREFIX, STORE_FILE } from '../store-files.ts';

export interface StoreDeps {
  root: string;
  appVersion: string;
  clock: Clock;
  /** Test hook for the fault harness (T027): called as each R-4 step completes. */
  onStep?: (step: BuildStep) => void;
  /** Free bytes in a folder (backups); defaults to the file system's answer. Tests override it. */
  freeBytesAt?: (dir: string) => number;
  /** Test hook for the backup fault harness (T061). */
  onBackupStep?: (step: BackupStep) => void;
}

export type BuildStep =
  | 'pending'
  | 'migrated'
  | 'filled' // all rows written, transaction not yet committed
  | 'committed'
  | 'closed'
  | 'renamed'
  | 'configured';

export function nowIso(clock: Clock): string {
  return new Date(clock.nowMs()).toISOString();
}

/** Creates `<parent>/<storeId>/store.db` with `fill` run in one transaction. Returns the final folder. */
export function buildStore(
  deps: StoreDeps,
  parent: string,
  storeId: string,
  fill: (db: Db) => void,
): string {
  const pending = path.join(parent, `${PENDING_PREFIX}${newUuidV7(deps.clock.nowMs())}`);
  const final = path.join(parent, storeId);
  mkdirSync(pending, { recursive: true });
  deps.onStep?.('pending');
  try {
    const db = openStore(path.join(pending, STORE_FILE));
    try {
      migrate(db, { appVersion: deps.appVersion, nowUtc: () => nowIso(deps.clock) });
      deps.onStep?.('migrated');
      withImmediate(db, () => {
        fill(db);
        deps.onStep?.('filled');
      });
      deps.onStep?.('committed');
      db.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
      db.close();
    }
    deps.onStep?.('closed');
    renameSync(pending, final);
    deps.onStep?.('renamed');
    return final;
  } catch (e) {
    rmSync(pending, { recursive: true, force: true, maxRetries: 3 });
    throw e;
  }
}
