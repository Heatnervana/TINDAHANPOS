// T028: training store isolation (AC-104, FR-012, FIS-13, OD-104, research R-12).
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DEMO_ACCOUNTS, newUuidV7 } from '@tindahanpos/contracts';
import { systemClock } from '@tindahanpos/domain';
import { AuditWriter, openStore } from '@tindahanpos/store-sqlite';
import { describe, expect, it } from 'vitest';
import type { Rejection } from '../src/index.ts';
import {
  assertTrainingAvailable,
  createBus,
  createStore,
  openTrainingStore,
  trainingCommands,
  verifySecret,
  type CallContext,
} from '../src/index.ts';
import { onCleanup, tempDir } from './helpers.ts';
import { boot } from './host-harness.ts';

const deps = (root: string) => ({ root, appVersion: '0.1.0+test', clock: systemClock });
const setupPayload = {
  business: { name: 'Real Store', address: 'Real address' },
  register: { name: 'Counter 1', number: 1 },
  owner: { displayName: 'Real Owner', username: 'realowner', password: 'real-owner-pass' },
};

function open(file: string) {
  const db = openStore(file);
  onCleanup(() => db.close());
  return db;
}

describe('training store (AC-104)', () => {
  it('is created apart from real stores, kind training, with exactly one demo account per role', () => {
    const root = tempDir();
    const training = openTrainingStore(deps(root));
    const file = path.join(root, 'training', training.storeId, 'store.db');
    expect(existsSync(file)).toBe(true);
    expect(existsSync(path.join(root, 'stores'))).toBe(false);
    const db = open(file);
    expect(db.prepare('SELECT kind, fiscal_status FROM store_meta').get()).toEqual({
      kind: 'training',
      fiscal_status: 'not_activated',
    });
    const users = db
      .prepare('SELECT username, role, secret_hash FROM app_user ORDER BY role')
      .all() as Array<{ username: string; role: string; secret_hash: string }>;
    expect(users.map((u) => [u.username, u.role])).toEqual(
      DEMO_ACCOUNTS.map((a) => [a.username, a.role]).sort((a, b) =>
        String(a[1]).localeCompare(String(b[1])),
      ),
    );
    for (const account of DEMO_ACCOUNTS) {
      const u = users.find((x) => x.username === account.username);
      expect(verifySecret(account.demoSecret, u?.secret_hash ?? '')).toBe(true);
    }
    expect(training.demoAccounts.map((a) => a.demoSecret).sort()).toEqual(
      DEMO_ACCOUNTS.map((a) => a.demoSecret).sort(),
    );
    expect(db.prepare('SELECT event FROM audit_entry').all()).toEqual([
      { event: 'training.opened' },
    ]);
  });

  it('opens the same training store again instead of making a second one', () => {
    const root = tempDir();
    const a = openTrainingStore(deps(root));
    const b = openTrainingStore(deps(root));
    expect(b.storeId).toBe(a.storeId);
    expect(readdirSync(path.join(root, 'training'))).toEqual([a.storeId]);
  });

  it('cannot be turned into a real store (store_meta.kind is immutable)', () => {
    const root = tempDir();
    const { storeId } = openTrainingStore(deps(root));
    const db = open(path.join(root, 'training', storeId, 'store.db'));
    expect(() => db.exec("UPDATE store_meta SET kind = 'real'")).toThrow(/immutable/);
  });

  it('shares no users with the real store', () => {
    const root = tempDir();
    const real = createStore(deps(root), newUuidV7(), setupPayload);
    const training = openTrainingStore(deps(root));
    const t = open(path.join(root, 'training', training.storeId, 'store.db'));
    const r = open(path.join(root, 'stores', real.storeId, 'store.db'));
    const tUsers = (
      t.prepare('SELECT username FROM app_user').all() as Array<{ username: string }>
    ).map((u) => u.username);
    expect(tUsers).not.toContain('realowner');
    expect(
      (r.prepare('SELECT username FROM app_user').all() as Array<{ username: string }>).map(
        (u) => u.username,
      ),
    ).toEqual(['realowner']);
  });

  it('is unavailable once the real store is fiscally activated (FIS-13)', () => {
    expect(() => assertTrainingAvailable('not_activated')).not.toThrow();
    for (const status of ['activated', 'pending_activation', '']) {
      expect(() => assertTrainingAvailable(status)).toThrow(
        expect.objectContaining({ code: 'TRAINING_UNAVAILABLE' }) as Rejection,
      );
    }
  });
});

function realBus(root: string, extra: Partial<Parameters<typeof trainingCommands>[0]> = {}) {
  const { storeId } = createStore(deps(root), newUuidV7(), setupPayload);
  const db = open(path.join(root, 'stores', storeId, 'store.db'));
  let removed = 0;
  const bus = createBus({
    db,
    audit: new AuditWriter(db, systemClock),
    handlers: trainingCommands({ ...deps(root), onTrainingRemoved: () => removed++, ...extra }),
  });
  // A real user: stored commands record who sent them (operation_result.actor_user_id).
  const ownerRow = db.prepare("SELECT user_id FROM app_user WHERE role = 'owner'").get() as {
    user_id: string;
  };
  const owner = { userId: ownerRow.user_id, role: 'owner' as const };
  const call = (type: string, payload: unknown, actor?: CallContext['actor']) =>
    bus.dispatch(
      { opId: newUuidV7(), type, v: 1, payload },
      { webContentsId: 1, ...(actor ? { actor } : {}) },
    );
  return { db, call, owner, removed: () => removed };
}
describe('training.reset and training.delete from the real store', () => {
  it('delete removes the training folder and is audited in the real store', () => {
    const root = tempDir();
    const { call, owner, db, removed } = realBus(root);
    const { storeId } = openTrainingStore(deps(root));
    // Its preview receipts (which may hold a trainee's senior/PWD test entries) go with it.
    const receipts = path.join(root, 'receipts', storeId, '2026-12-10');
    mkdirSync(receipts, { recursive: true });
    writeFileSync(path.join(receipts, '000001-original-x.txt'), 'receipt');
    expect(call('training.delete', { storeId }, owner)).toMatchObject({ status: 'ok', result: {} });
    expect(existsSync(path.join(root, 'training', storeId))).toBe(false);
    expect(existsSync(path.join(root, 'receipts', storeId))).toBe(false);
    expect(removed()).toBe(1);
    expect(
      db.prepare("SELECT event, target FROM audit_entry WHERE event = 'training.deleted'").all(),
    ).toEqual([{ event: 'training.deleted', target: `store:${storeId}` }]);
  });

  it('reset replaces the training store with a fresh one', () => {
    const root = tempDir();
    const { call, owner, db } = realBus(root);
    const before = openTrainingStore(deps(root));
    mkdirSync(path.join(root, 'receipts', before.storeId), { recursive: true });
    expect(
      call('training.reset', { storeId: before.storeId }, { ...owner, role: 'manager' }),
    ).toMatchObject({ status: 'ok' });
    expect(existsSync(path.join(root, 'training', before.storeId))).toBe(false);
    expect(existsSync(path.join(root, 'receipts', before.storeId))).toBe(false);
    const after = readdirSync(path.join(root, 'training'));
    expect(after).toHaveLength(1);
    expect(after[0]).not.toBe(before.storeId);
    expect(
      db.prepare("SELECT count(*) AS n FROM audit_entry WHERE event = 'training.reset'").get(),
    ).toEqual({ n: 1 });
  });

  it('refuses cashiers, missing sessions and real store ids', () => {
    const root = tempDir();
    const { call, owner } = realBus(root);
    const { storeId } = openTrainingStore(deps(root));
    expect(call('training.delete', { storeId }, { ...owner, role: 'cashier' })).toMatchObject({
      error: { code: 'PERMISSION_DENIED' },
    });
    expect(call('training.delete', { storeId })).toMatchObject({
      error: { code: 'NOT_SIGNED_IN', retryable: true },
    });
    expect(call('training.delete', { storeId: newUuidV7() }, owner)).toMatchObject({
      error: { code: 'NOT_TRAINING' },
    });
    expect(existsSync(path.join(root, 'training', storeId))).toBe(true);
  });
});

describe('training through the service host', () => {
  it('opens from the welcome screen, shows the banner mode, and is not reopened after a restart', async () => {
    const first = await boot();
    const opened = await first.send({
      opId: newUuidV7(),
      type: 'setup.openTraining',
      v: 1,
      payload: {},
    });
    expect(opened).toMatchObject({ status: 'ok', result: { storeId: expect.any(String) } });
    expect((opened.result as { demoAccounts: unknown[] }).demoAccounts).toHaveLength(3);
    expect(await first.send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: { mode: 'training', store: { kind: 'training' } },
    });
    expect(await first.send({ type: 'auth.listUsers', v: 1, payload: {} })).toMatchObject({
      status: 'ok',
      result: expect.arrayContaining([
        expect.objectContaining({ role: 'cashier', secretKind: 'pin' }),
      ]),
    });
    expect(
      await first.send({
        opId: newUuidV7(),
        type: 'setup.createStore',
        v: 1,
        payload: setupPayload,
      }),
    ).toMatchObject({
      error: { code: 'NOT_ALLOWED_IN_MODE' },
    });
    await first.host.stop();
    const second = await boot(first.dataDir);
    expect(await second.send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: { mode: 'noStore' },
    });
  });

  it('from a real store, opening training needs a signed-in owner or manager (Settings, US2)', async () => {
    const { send } = await boot();
    await send({ opId: newUuidV7(), type: 'setup.createStore', v: 1, payload: setupPayload });
    expect(
      await send({ opId: newUuidV7(), type: 'setup.openTraining', v: 1, payload: {} }),
    ).toMatchObject({
      error: { code: 'NOT_SIGNED_IN' },
    });
  });
});

describe('review fixes (training)', () => {
  it('a reset whose new store cannot be built deletes nothing and audits nothing', () => {
    const root = tempDir();
    const before = openTrainingStore(deps(root));
    const { call, owner, db } = realBus(root, {
      onStep: (step) => {
        if (step === 'migrated') throw new Error('disk full (simulated)');
      },
    });
    expect(call('training.reset', { storeId: before.storeId }, owner)).toMatchObject({
      status: 'error',
      error: { code: 'INTERNAL' },
    });
    expect(readdirSync(path.join(root, 'training'))).toEqual([before.storeId]);
    expect(
      db.prepare("SELECT count(*) AS n FROM audit_entry WHERE event = 'training.reset'").get(),
    ).toEqual({
      n: 0,
    });
  });

  it('a training store that cannot be opened is rebuilt (training data is disposable)', () => {
    const root = tempDir();
    const broken = newUuidV7();
    mkdirSync(path.join(root, 'training', broken), { recursive: true });
    writeFileSync(path.join(root, 'training', broken, 'store.db'), 'not a database'.repeat(200));
    const opened = openTrainingStore(deps(root));
    expect(opened.storeId).not.toBe(broken);
    expect(readdirSync(path.join(root, 'training'))).toEqual([opened.storeId]);
    expect(opened.demoAccounts).toHaveLength(3);
  });

  it('a training store written by a newer app is rebuilt too', () => {
    const root = tempDir();
    const first = openTrainingStore(deps(root));
    const db = openStore(path.join(root, 'training', first.storeId, 'store.db'));
    db.pragma('user_version = 99');
    db.close();
    const again = openTrainingStore(deps(root));
    expect(again.storeId).not.toBe(first.storeId);
    expect(readdirSync(path.join(root, 'training'))).toEqual([again.storeId]);
  });

  it('a retried setup.openTraining (same opId) returns the same store once training is open, and audits once', async () => {
    const { send, dataDir } = await boot();
    const opId = newUuidV7();
    const first = await send({ opId, type: 'setup.openTraining', v: 1, payload: {} });
    const retry = await send({ opId, type: 'setup.openTraining', v: 1, payload: {} });
    expect(first).toMatchObject({ opId, status: 'ok' });
    expect(retry).toEqual(first);
    const storeId = (first.result as { storeId: string }).storeId;
    const db = openStore(path.join(dataDir, 'training', storeId, 'store.db'), { readonly: true });
    onCleanup(() => db.close());
    expect(
      db.prepare("SELECT count(*) AS n FROM audit_entry WHERE event = 'training.opened'").get(),
    ).toEqual({ n: 1 });
  });

  it('the same opId after a restart reopens without a second training.opened entry', async () => {
    const root = tempDir();
    const opId = newUuidV7();
    const a = openTrainingStore(deps(root), opId);
    const b = openTrainingStore(deps(root), opId);
    expect(b.storeId).toBe(a.storeId);
    const db = open(path.join(root, 'training', a.storeId, 'store.db'));
    expect(
      db.prepare("SELECT count(*) AS n FROM audit_entry WHERE event = 'training.opened'").get(),
    ).toEqual({
      n: 1,
    });
  });
});
