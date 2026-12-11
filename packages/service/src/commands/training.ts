// T031: the training store (AC-104, FR-012, FIS-13, OD-104; research R-12).
// It lives under <root>\training\<id>\, is kind=training (immutable in store_meta), holds only the
// synthetic demo accounts, and is never named in machine.json, so it is never reopened at start.
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DEMO_ACCOUNTS, isUuidV7, newUuidV7, COMMANDS } from '@tindahanpos/contracts';
import { AuditWriter, migrate, openStore, type Db } from '@tindahanpos/store-sqlite';
import { authorize } from '../auth/credentials.ts';
import { defineCommand, type HandlerArgs } from '../bus.ts';
import { Rejection } from '../rejection.ts';
import { hashSecret } from '../secrets.ts';
import { storeFolders, trainingDir, trainingStoreFile } from '../store-files.ts';
import { buildStore, nowIso, type StoreDeps } from './build-store.ts';

export interface DemoAccountView {
  userId: string;
  displayName: string;
  role: 'owner' | 'manager' | 'cashier';
  secretKind: 'pin' | 'password';
  demoSecret: string;
}

export interface OpenedTraining {
  storeId: string;
  demoAccounts: DemoAccountView[];
}

/** FIS-13: no training once the real store is fiscally activated. */
export function assertTrainingAvailable(fiscalStatus: string): void {
  if (fiscalStatus !== 'not_activated') {
    throw new Rejection(
      'TRAINING_UNAVAILABLE',
      'Training is not available on a fiscally activated store',
    );
  }
}

function demoAccountsOf(db: Db): DemoAccountView[] {
  const rows = db
    .prepare('SELECT user_id, username, secret_kind FROM app_user WHERE active = 1')
    .all() as Array<{
    user_id: string;
    username: string;
    secret_kind: 'pin' | 'password';
  }>;
  return DEMO_ACCOUNTS.flatMap((a) => {
    const row = rows.find((r) => r.username === a.username);
    return row
      ? [
          {
            userId: row.user_id,
            displayName: a.displayName,
            role: a.role,
            secretKind: row.secret_kind,
            demoSecret: a.demoSecret,
          },
        ]
      : [];
  });
}

function seedTraining(deps: StoreDeps, storeId: string) {
  const hashes = DEMO_ACCOUNTS.map((a) => hashSecret(a.demoSecret));
  return (db: Db) => {
    const now = nowIso(deps.clock);
    const ms = deps.clock.nowMs();
    db.prepare(
      `INSERT INTO store_meta (store_id, kind, business_name, address, tax_registration, fiscal_status,
         currency, timezone, created_utc, setup_completed)
       VALUES (?, 'training', 'Training store', 'Not a real address', 'unconfirmed', 'not_activated',
         'PHP', 'Asia/Manila', ?, 1)`,
    ).run(storeId, now);
    db.prepare(
      "INSERT INTO register (register_id, name, number, active) VALUES (?, 'Training counter', 1, 1)",
    ).run(newUuidV7(ms));
    const insert = db.prepare(
      `INSERT INTO app_user (user_id, username, display_name, role, secret_kind, secret_hash, active,
         created_utc, updated_utc) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    );
    DEMO_ACCOUNTS.forEach((a, i) => {
      insert.run(
        newUuidV7(ms),
        a.username,
        a.displayName,
        a.role,
        a.role === 'cashier' ? 'pin' : 'password',
        hashes[i],
        now,
        now,
      );
    });
  };
}

/** The answer to setup.openTraining for an open training store. */
export function trainingView(db: Db, storeId: string): OpenedTraining {
  return { storeId, demoAccounts: demoAccountsOf(db) };
}

function openExisting(deps: StoreDeps, storeId: string, opId: string | undefined): OpenedTraining {
  const db = openStore(trainingStoreFile(deps.root, storeId));
  try {
    migrate(db, { appVersion: deps.appVersion, nowUtc: () => nowIso(deps.clock) });
    // One entry per user intent: a retry with the same opId (even after a restart) adds nothing.
    const seen =
      opId !== undefined &&
      db
        .prepare("SELECT 1 FROM audit_entry WHERE event = 'training.opened' AND op_id = ?")
        .get(opId) !== undefined;
    if (!seen) {
      new AuditWriter(db, deps.clock).append({
        event: 'training.opened',
        result: 'ok',
        target: `store:${storeId}`,
        opId: opId ?? null,
      });
    }
    return trainingView(db, storeId);
  } finally {
    db.close();
  }
}

/**
 * Opens the training store, creating it on first use. There is at most one; opening again returns
 * the same store, so a retried setup.openTraining never makes a second one. Training data is
 * synthetic and disposable: a training store that cannot be opened (damaged, or written by a newer
 * app) is deleted and rebuilt instead of blocking training.
 */
export function openTrainingStore(deps: StoreDeps, opId?: string): OpenedTraining {
  const dir = trainingDir(deps.root);
  for (const storeId of storeFolders(dir)) {
    try {
      return openExisting(deps, storeId, opId);
    } catch {
      rmSync(path.join(dir, storeId), { recursive: true, force: true, maxRetries: 3 });
    }
  }
  const storeId = newUuidV7(deps.clock.nowMs());
  buildStore(deps, dir, storeId, seedTraining(deps, storeId));
  return openExisting(deps, storeId, opId);
}

function fiscalStatus(db: Db): string {
  return (
    (
      db.prepare('SELECT fiscal_status FROM store_meta').get() as
        { fiscal_status: string } | undefined
    )?.fiscal_status ?? ''
  );
}

export interface TrainingCommandDeps extends StoreDeps {
  /** The host closes the training store if it has it open. */
  onTrainingRemoved?: (storeId: string) => void;
  /** The host switches to the training store (opened from Settings by an owner or manager). */
  onTrainingOpened?: (opened: OpenedTraining) => void;
  /** Ends the opener's real-store session in the command's transaction (audited as a switch). */
  endSession?: (args: HandlerArgs<unknown>) => void;
}

/** Commands run from the real store: open training (Settings, US2), reset and delete. */
export function trainingCommands(deps: TrainingCommandDeps) {
  const existing = (storeId: string) => {
    const folder = path.join(trainingDir(deps.root), storeId);
    if (!isUuidV7(storeId) || !existsSync(trainingStoreFile(deps.root, storeId))) {
      throw new Rejection('NOT_TRAINING', 'No training store with this id');
    }
    return folder;
  };
  const remove = (folder: string, storeId: string) => {
    deps.onTrainingRemoved?.(storeId);
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
    // Its preview receipts go too (FR-032). If they cannot be removed now, the next start does it.
    try {
      rmSync(path.join(deps.root, 'receipts', storeId), {
        recursive: true,
        force: true,
        maxRetries: 3,
      });
    } catch {
      // removeOrphanReceipts at the next start.
    }
  };

  return [
    defineCommand({
      type: 'setup.openTraining',
      kind: 'W',
      payload: COMMANDS['setup.openTraining'].payload,
      execute: (args) => {
        authorize(args, 'training.manage');
        const { db, opId } = args;
        assertTrainingAvailable(fiscalStatus(db));
        const opened = openTrainingStore(deps, opId);
        deps.endSession?.(args);
        deps.onTrainingOpened?.(opened);
        return opened;
      },
    }),
    defineCommand({
      type: 'training.delete',
      kind: 'W',
      payload: COMMANDS['training.delete'].payload,
      execute: (args) => {
        const actor = authorize(args, 'training.manage').userId;
        const { db, payload, audit } = args;
        assertTrainingAvailable(fiscalStatus(db));
        const folder = existing(payload.storeId);
        audit({
          event: 'training.deleted',
          result: 'ok',
          actorUserId: actor,
          target: `store:${payload.storeId}`,
        });
        remove(folder, payload.storeId); // last: if it throws, the audit entry rolls back too
        return {};
      },
    }),
    defineCommand({
      type: 'training.reset',
      kind: 'W',
      payload: COMMANDS['training.reset'].payload,
      execute: (args) => {
        const actor = authorize(args, 'training.manage').userId;
        const { db, payload, audit } = args;
        assertTrainingAvailable(fiscalStatus(db));
        const folder = existing(payload.storeId);
        // Build the new store first: if that fails, nothing has been deleted and the audit entry
        // rolls back with the command. Deleting the old store is the last step.
        const fresh = newUuidV7(deps.clock.nowMs());
        const freshFolder = buildStore(
          deps,
          trainingDir(deps.root),
          fresh,
          seedTraining(deps, fresh),
        );
        audit({
          event: 'training.reset',
          result: 'ok',
          actorUserId: actor,
          target: `store:${payload.storeId}`,
        });
        try {
          remove(folder, payload.storeId);
        } catch (e) {
          rmSync(freshFolder, { recursive: true, force: true, maxRetries: 3 });
          throw e;
        }
        return {};
      },
    }),
  ];
}
