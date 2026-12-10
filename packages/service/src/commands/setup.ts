// T030: setup.createStore (AC-102, AC-103; FR-010, FR-011; research R-4).
// Runs before any store exists, so the service host calls createStore directly (there is no bus
// yet). The operation_result for the opId is written into the new store, in the same transaction
// as everything else: once the store is open, a retry with the same opId replays from it.
import { COMMANDS, describeIssues, newUuidV7 } from '@tindahanpos/contracts';
import { AuditWriter } from '@tindahanpos/store-sqlite';
import { defineCommand, requestHash } from '../bus.ts';
import { Rejection } from '../rejection.ts';
import { hashSecret, newRecoveryCode, normalizeRecoveryCode } from '../secrets.ts';
import { machineConfigExists, storesDir, writeMachineConfig } from '../store-files.ts';
import { buildStore, nowIso, type StoreDeps } from './build-store.ts';

export interface CreatedStore {
  storeId: string;
  recoveryCode: string;
}

/** What is stored for a replay: the code is shown once only (contracts/commands.md § redaction). */
export const REPLAYED_SECRET = Object.freeze({ replayed: true, recoveryCodeShown: true });

const alreadySetUp = () => new Rejection('ALREADY_SET_UP', 'This PC already has a store');

export function createStore(deps: StoreDeps, opId: string, raw: unknown): CreatedStore {
  const parsed = COMMANDS['setup.createStore'].payload.safeParse(raw);
  if (!parsed.success) throw new Rejection('VALIDATION', describeIssues(parsed.error));
  let hash: string;
  try {
    hash = requestHash('setup.createStore', raw);
  } catch {
    throw new Rejection('VALIDATION', 'Payload contains values that are not plain JSON');
  }
  if (machineConfigExists(deps.root)) throw alreadySetUp();

  const { business, register, owner } = parsed.data;
  const ms = deps.clock.nowMs();
  const storeId = newUuidV7(ms);
  const ownerId = newUuidV7(ms);
  const recoveryCode = newRecoveryCode();
  // Slow hashes run before the transaction, so the write lock is held briefly.
  const ownerHash = hashSecret(owner.password);
  const codeHash = hashSecret(normalizeRecoveryCode(recoveryCode));

  buildStore(deps, storesDir(deps.root), storeId, (db) => {
    const now = nowIso(deps.clock);
    db.prepare(
      `INSERT INTO store_meta (store_id, kind, business_name, address, tin, tax_registration,
         fiscal_status, currency, timezone, created_utc, setup_completed)
       VALUES (?, 'real', ?, ?, ?, 'unconfirmed', 'not_activated', 'PHP', 'Asia/Manila', ?, 1)`,
    ).run(storeId, business.name, business.address, business.tin || null, now);
    db.prepare('INSERT INTO register (register_id, name, number, active) VALUES (?, ?, ?, 1)').run(
      newUuidV7(ms),
      register.name,
      register.number,
    );
    db.prepare(
      `INSERT INTO app_user (user_id, username, display_name, role, secret_kind, secret_hash, active,
         created_utc, updated_utc)
       VALUES (?, ?, ?, 'owner', 'password', ?, 1, ?, ?)`,
    ).run(ownerId, owner.username, owner.displayName, ownerHash, now, now);
    db.prepare('INSERT INTO recovery_code (code_id, code_hash, issued_utc) VALUES (?, ?, ?)').run(
      newUuidV7(ms),
      codeHash,
      now,
    );
    new AuditWriter(db, deps.clock).append({
      event: 'store.created',
      result: 'ok',
      actorUserId: ownerId,
      target: `store:${storeId}`,
      opId,
      detail: { registerNumber: register.number },
    });
    db.prepare(
      `INSERT INTO operation_result (op_id, type, request_hash, status, result_json, committed_at_utc)
       VALUES (?, 'setup.createStore', ?, 'ok', ?, ?)`,
    ).run(opId, hash, JSON.stringify(REPLAYED_SECRET), now);
  });

  writeMachineConfig(deps.root, { activeStoreId: storeId });
  deps.onStep?.('configured');
  return { storeId, recoveryCode };
}

/**
 * Once a store is open, setup.createStore only ever replays (the bus answers a known opId from
 * operation_result) or refuses a new attempt.
 */
export const setupWhenReady = defineCommand({
  type: 'setup.createStore',
  kind: 'W',
  access: 'public',
  payload: COMMANDS['setup.createStore'].payload,
  execute: (): never => {
    throw alreadySetUp();
  },
});
