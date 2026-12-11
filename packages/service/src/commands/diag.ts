// T068 / US8: diag.summary and diag.exportBundle with a store open (owner, manager: `diag.view`).
// Without a store (recovery mode, AC-802) the host answers them itself (host.ts), with no sign-in.
import { COMMANDS } from '@tindahanpos/contracts';
import type { Clock } from '@tindahanpos/domain';
import { defineCommand } from '../bus.ts';
import { authorize } from '../auth/credentials.ts';
import {
  buildBundle,
  bundleFileName,
  BundleWriteError,
  diagSummary,
  writeBundle,
  type DiagEnv,
} from '../diag.ts';
import { Rejection } from '../rejection.ts';

export function bundleRejection(e: unknown): Rejection {
  const exists = e instanceof BundleWriteError && e.message === 'exists';
  return new Rejection(
    'DEST_UNWRITABLE',
    exists
      ? 'A file with this name is already there. Try again in a moment.'
      : 'TindahanPOS cannot write there. Check that the drive is plugged in, or choose another folder.',
    { keepEffects: true },
  );
}

export function diagCommands(env: () => DiagEnv, clock: Clock, kind: 'real' | 'training') {
  return [
    defineCommand({
      type: 'diag.summary',
      kind: 'R',
      payload: COMMANDS['diag.summary'].payload,
      execute: (args) => {
        authorize(args, 'diag.view', 'diagnostics');
        return diagSummary(env(), args.db);
      },
    }),
    defineCommand({
      type: 'diag.exportBundle',
      kind: 'W',
      payload: COMMANDS['diag.exportBundle'].payload,
      execute: (args) => {
        const actor = authorize(args, 'diag.view', 'diagnostics');
        const nowMs = clock.nowMs();
        const name = bundleFileName(kind, nowMs);
        let file: string;
        try {
          file = writeBundle(args.payload.destinationDir, name, buildBundle(env(), args.db, nowMs));
        } catch (e) {
          args.audit({
            event: 'diag.bundle_exported',
            result: 'failed',
            actorUserId: actor.userId,
            target: 'diagnostics',
            detail: { why: e instanceof BundleWriteError ? e.message : 'write failed' },
          });
          throw bundleRejection(e);
        }
        args.audit({
          event: 'diag.bundle_exported',
          result: 'ok',
          actorUserId: actor.userId,
          target: 'diagnostics',
          detail: { file: name },
        });
        return { path: file };
      },
    }),
  ];
}
