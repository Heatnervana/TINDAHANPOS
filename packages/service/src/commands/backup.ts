// T062 / US7: backup.now (AC-701–AC-703). The copy is made before the command's transaction (a
// VACUUM INTO cannot run inside one; bus `prepare`), then the command records it: backup_record
// (manual, verified, counts per table) and the audit entry, with the operation result, in one
// transaction. A refused or failed backup leaves no file under its final name (store-sqlite backup.ts)
// and is audited as backup.failed.
import { existsSync, statfsSync } from 'node:fs';
import path from 'node:path';
import { COMMANDS, newUuidV7 } from '@tindahanpos/contracts';
import { can, exportFileName, type Clock } from '@tindahanpos/domain';
import {
  backupStore,
  BackupError,
  partialPathOf,
  type BackupStep,
  type SnapshotResult,
} from '@tindahanpos/store-sqlite';
import { defineCommand } from '../bus.ts';
import { authorize } from '../auth/credentials.ts';
import { Rejection } from '../rejection.ts';

const MANILA_OFFSET_MS = 8 * 3_600_000;

/** tindahanpos-backup-20261210-090500.db (Manila time), TRAINING- first for a training store. */
export function backupFileName(kind: 'real' | 'training', nowMs: number): string {
  const stamp = new Date(nowMs + MANILA_OFFSET_MS)
    .toISOString()
    .slice(0, 19)
    .replace(/[-:]/g, '')
    .replace('T', '-');
  return exportFileName(kind, `tindahanpos-backup-${stamp}.db`);
}

function freeBytes(dir: string): number {
  try {
    const s = statfsSync(dir);
    return s.bavail * s.bsize;
  } catch {
    // An unreachable folder is reported by the backup itself as unwritable.
    return Number.MAX_SAFE_INTEGER;
  }
}

function rejectionFor(e: unknown): Rejection {
  if (e instanceof BackupError) {
    switch (e.kind) {
      case 'full':
        return new Rejection(
          'DEST_FULL',
          'There is not enough free space there. Choose another place or free some space.',
          { keepEffects: true },
        );
      case 'verify':
        return new Rejection(
          'VERIFY_FAILED',
          'The copy did not match the store, so it was removed. Try again or choose another place.',
          { keepEffects: true },
        );
      case 'exists':
        return new Rejection(
          'DEST_UNWRITABLE',
          'A file with this name is already there. Try again in a moment.',
          { keepEffects: true },
        );
      case 'unwritable':
        return new Rejection(
          'DEST_UNWRITABLE',
          'TindahanPOS cannot write there. Check that the drive is plugged in, or choose another folder.',
          { keepEffects: true },
        );
    }
  }
  return new Rejection(
    'DEST_UNWRITABLE',
    'The backup could not be written there. Choose another folder.',
    { keepEffects: true },
  );
}

/** A name not yet used in `dir`: a second backup in the same second gets -2, -3, … */
function freeName(dir: string, name: string): string {
  const stem = name.replace(/\.db$/, '');
  for (let n = 1; n < 100; n++) {
    const candidate = n === 1 ? name : `${stem}-${n}.db`;
    const full = path.join(dir, candidate);
    if (!existsSync(full) && !existsSync(partialPathOf(full))) return candidate;
  }
  return name; // backupStore then reports that the name is taken
}

export function backupCommands(
  clock: Clock,
  kind: 'real' | 'training',
  hooks: {
    freeBytesAt?: ((dir: string) => number) | undefined;
    onStep?: ((step: BackupStep) => void) | undefined;
  } = {},
) {
  const freeBytesAt = hooks.freeBytesAt ?? freeBytes;
  return [
    defineCommand({
      type: 'backup.now',
      kind: 'W',
      payload: COMMANDS['backup.now'].payload,
      // Only for someone allowed: a refusal is audited by execute, and no file is made.
      prepare: ({ db, payload, ctx }): SnapshotResult | null => {
        if (!ctx.actor || !can(ctx.actor.role, 'backup.now')) return null;
        const dir = payload.destinationDir;
        const name = freeName(dir, backupFileName(kind, clock.nowMs()));
        return backupStore(db, path.join(dir, name), {
          freeBytes: freeBytesAt(dir),
          ...(hooks.onStep ? { onStep: hooks.onStep } : {}),
        });
      },
      execute: (args) => {
        const actor = authorize(args, 'backup.now', 'backup');
        const prepared = args.prepared;
        if (!prepared || ('value' in prepared && prepared.value === null)) {
          // prepare did not run (it always runs for a valid payload from an allowed user).
          throw new Rejection('INTERNAL', 'The backup did not run', { retryable: true });
        }
        if ('error' in prepared) {
          const rejection = rejectionFor(prepared.error);
          args.audit({
            event: 'backup.failed',
            result: 'failed',
            actorUserId: actor.userId,
            target: 'backup',
            detail: { why: rejection.code },
          });
          throw rejection;
        }
        const copy = prepared.value as SnapshotResult;
        const now = clock.nowMs();
        args.db
          .prepare(
            `INSERT INTO backup_record (backup_id, kind, path, size_bytes, verified, detail_json, created_utc)
             VALUES (?, 'manual', ?, ?, 1, ?, ?)`,
          )
          .run(
            newUuidV7(now),
            copy.path,
            copy.sizeBytes,
            JSON.stringify({ counts: copy.counts }),
            new Date(now).toISOString(),
          );
        args.audit({
          event: 'backup.created',
          result: 'ok',
          actorUserId: actor.userId,
          target: 'backup',
          detail: { file: path.basename(copy.path), sizeBytes: copy.sizeBytes },
        });
        return { path: copy.path, sizeBytes: copy.sizeBytes, verified: true as const };
      },
    }),
  ];
}
