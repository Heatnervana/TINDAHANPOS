// T026: first-run setup (AC-102, AC-103; FR-010, FR-011; research R-4; data-model.md).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isUuidV7, newUuidV7 } from '@tindahanpos/contracts';
import { systemClock } from '@tindahanpos/domain';
import { MIGRATIONS, openStore, verifyChain } from '@tindahanpos/store-sqlite';
import { describe, expect, it } from 'vitest';
import type { Rejection } from '../src/index.ts';
import { cleanPending, createStore, readMachineConfig, verifySecret } from '../src/index.ts';
import { onCleanup, tempDir } from './helpers.ts';
import { boot } from './host-harness.ts';

const valid = () => ({
  business: {
    name: 'Sari-Sari ni Aling Nena',
    address: 'Purok 3, Barangay Uno, Bayan',
    tin: '000-000-000-000',
  },
  register: { name: 'Counter 1', number: 1 },
  owner: { displayName: 'Nena Santos', username: 'Nena', password: 'synthetic-pass-1' },
});

const deps = (root: string) => ({ root, appVersion: '0.1.0+test', clock: systemClock });

function readStore(root: string, storeId: string) {
  const db = openStore(path.join(root, 'stores', storeId, 'store.db'), { readonly: true });
  onCleanup(() => db.close());
  return db;
}

describe('setup.createStore (AC-102)', () => {
  it('creates store, register, owner, recovery code and the store.created audit entry in one store', () => {
    const root = tempDir();
    const opId = newUuidV7();
    const result = createStore(deps(root), opId, valid());
    expect(isUuidV7(result.storeId)).toBe(true);
    expect(result.recoveryCode).toMatch(/^[0-9A-Z]{5}(-[0-9A-Z]{5}){3}$/);
    expect(readMachineConfig(root)).toEqual({ activeStoreId: result.storeId });

    const db = readStore(root, result.storeId);
    expect(db.prepare('SELECT * FROM store_meta').get()).toMatchObject({
      store_id: result.storeId,
      kind: 'real',
      business_name: 'Sari-Sari ni Aling Nena',
      address: 'Purok 3, Barangay Uno, Bayan',
      tin: '000-000-000-000',
      tax_registration: 'unconfirmed',
      fiscal_status: 'not_activated',
      currency: 'PHP',
      timezone: 'Asia/Manila',
      idle_lock_minutes: 5,
      setup_completed: 1,
    });
    expect(db.prepare('SELECT name, number, active FROM register').all()).toEqual([
      { name: 'Counter 1', number: 1, active: 1 },
    ]);
    const owner = db.prepare('SELECT * FROM app_user').get() as Record<string, unknown>;
    expect(owner).toMatchObject({
      username: 'nena',
      display_name: 'Nena Santos',
      role: 'owner',
      secret_kind: 'password',
      active: 1,
      failed_count: 0,
    });
    expect(verifySecret('synthetic-pass-1', String(owner['secret_hash']))).toBe(true);
    const codes = db.prepare('SELECT code_hash, consumed_utc FROM recovery_code').all() as Array<{
      code_hash: string;
      consumed_utc: null;
    }>;
    expect(codes).toHaveLength(1);
    expect(codes[0]?.consumed_utc).toBeNull();
    expect(verifySecret(result.recoveryCode.replace(/-/g, ''), codes[0]?.code_hash ?? '')).toBe(
      true,
    );

    const audit = db
      .prepare('SELECT event, result, actor_user_id, op_id, target FROM audit_entry')
      .all();
    expect(audit).toEqual([
      {
        event: 'store.created',
        result: 'ok',
        actor_user_id: owner['user_id'],
        op_id: opId,
        target: `store:${result.storeId}`,
      },
    ]);
    expect(verifyChain(db).ok).toBe(true);
  });

  it('records the operation result without the recovery code or the password (redaction rules)', () => {
    const root = tempDir();
    const opId = newUuidV7();
    const { storeId, recoveryCode } = createStore(deps(root), opId, valid());
    const db = readStore(root, storeId);
    const row = db
      .prepare(
        'SELECT type, status, result_json, request_hash FROM operation_result WHERE op_id = ?',
      )
      .get(opId) as Record<string, string>;
    expect(row).toMatchObject({ type: 'setup.createStore', status: 'ok' });
    expect(JSON.parse(row['result_json'] ?? '')).toEqual({
      replayed: true,
      recoveryCodeShown: true,
    });
    const everything = readFileSync(path.join(root, 'stores', storeId, 'store.db')).toString(
      'latin1',
    );
    expect(everything).not.toContain(recoveryCode);
    expect(everything).not.toContain('synthetic-pass-1');
  });

  it('gives every store a unique identifier (FR-011)', () => {
    const a = createStore(deps(tempDir()), newUuidV7(), valid());
    const b = createStore(deps(tempDir()), newUuidV7(), valid());
    expect(a.storeId).not.toBe(b.storeId);
  });

  it('refuses a second setup on the same PC with ALREADY_SET_UP', () => {
    const root = tempDir();
    createStore(deps(root), newUuidV7(), valid());
    expect(() => createStore(deps(root), newUuidV7(), valid())).toThrow(
      expect.objectContaining({ code: 'ALREADY_SET_UP' }) as Rejection,
    );
    expect(readdirSync(path.join(root, 'stores'))).toHaveLength(1);
  });

  it('leaves no .pending folder behind', () => {
    const root = tempDir();
    createStore(deps(root), newUuidV7(), valid());
    expect(readdirSync(path.join(root, 'stores')).filter((n) => n.startsWith('.pending-'))).toEqual(
      [],
    );
  });
});

describe('setup validation (data-model.md validation summary)', () => {
  const cases: Array<[string, (v: ReturnType<typeof valid>) => void]> = [
    ['store_meta.business_name empty', (v) => (v.business.name = '  ')],
    ['store_meta.business_name > 120', (v) => (v.business.name = 'x'.repeat(121))],
    ['store_meta.address empty', (v) => (v.business.address = '')],
    ['store_meta.address > 300', (v) => (v.business.address = 'x'.repeat(301))],
    ['register.name empty', (v) => (v.register.name = '')],
    ['register.name > 40', (v) => (v.register.name = 'x'.repeat(41))],
    ['register.number 0', (v) => (v.register.number = 0)],
    ['register.number 100', (v) => (v.register.number = 100)],
    ['app_user.username too short', (v) => (v.owner.username = 'ab')],
    ['app_user.username bad character', (v) => (v.owner.username = 'nena santos')],
    ['app_user.display_name empty', (v) => (v.owner.displayName = '')],
    ['app_user.display_name > 60', (v) => (v.owner.displayName = 'x'.repeat(61))],
    ['password < 8', (v) => (v.owner.password = 'short12')],
  ];
  for (const [name, mutate] of cases) {
    it(`rejects ${name} with VALIDATION and creates nothing`, () => {
      const root = tempDir();
      const v = valid();
      mutate(v);
      expect(() => createStore(deps(root), newUuidV7(), v)).toThrow(
        expect.objectContaining({ code: 'VALIDATION' }) as Rejection,
      );
      expect(readMachineConfig(root)).toBeNull();
      expect(
        existsSync(path.join(root, 'stores')) ? readdirSync(path.join(root, 'stores')) : [],
      ).toEqual([]);
    });
  }

  it('rejects a password equal to the username, in any case', () => {
    const v = valid();
    v.owner.username = 'nenastore';
    v.owner.password = 'NenaStore';
    expect(() => createStore(deps(tempDir()), newUuidV7(), v)).toThrow(
      expect.objectContaining({ code: 'VALIDATION' }) as Rejection,
    );
  });

  it('never echoes the password in a validation message', () => {
    const v = valid();
    v.owner.password = 'abc';
    try {
      createStore(deps(tempDir()), newUuidV7(), v);
    } catch (e) {
      expect((e as Error).message).not.toContain('abc');
    }
  });
});

describe('interrupted setup (AC-103, research R-4)', () => {
  it('deletes leftover .pending folders at start', () => {
    const root = tempDir();
    mkdirSync(path.join(root, 'stores', '.pending-0190aaaa'), { recursive: true });
    writeFileSync(path.join(root, 'stores', '.pending-0190aaaa', 'store.db'), 'half');
    expect(cleanPending(root)).toEqual(['.pending-0190aaaa']);
    expect(readdirSync(path.join(root, 'stores'))).toEqual([]);
  });

  it('treats machine.json as the commit point: an unreferenced store folder is not opened', async () => {
    const root = tempDir();
    const { storeId } = createStore(deps(root), newUuidV7(), valid());
    const { rmSync } = await import('node:fs');
    rmSync(path.join(root, 'config', 'machine.json'));
    const { send } = await boot(root);
    expect(await send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: { mode: 'noStore' },
    });
    expect(existsSync(path.join(root, 'stores', storeId, 'store.db'))).toBe(true); // never deleted
  });
});

describe('setup through the service host', () => {
  it('creates the store, switches to ready, replays the same opId redacted, refuses a new one', async () => {
    const { send, dataDir } = await boot();
    const opId = newUuidV7();
    const created = await send({ opId, type: 'setup.createStore', v: 1, payload: valid() });
    expect(created).toMatchObject({
      opId,
      status: 'ok',
      result: { storeId: expect.any(String), recoveryCode: expect.any(String) },
    });
    expect(await send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: {
        mode: 'ready',
        store: { kind: 'real', businessName: 'Sari-Sari ni Aling Nena' },
        schemaVersion: MIGRATIONS.length,
      },
    });
    expect(await send({ opId, type: 'setup.createStore', v: 1, payload: valid() })).toEqual({
      opId,
      status: 'ok',
      result: { replayed: true, recoveryCodeShown: true },
    });
    expect(
      await send({ opId: newUuidV7(), type: 'setup.createStore', v: 1, payload: valid() }),
    ).toMatchObject({
      status: 'rejected',
      error: { code: 'ALREADY_SET_UP' },
    });
    expect(readMachineConfig(dataDir)?.activeStoreId).toBe(
      (created.result as { storeId: string }).storeId,
    );
  });

  it('returns VALIDATION for a bad payload without creating anything', async () => {
    const { send, dataDir } = await boot();
    const v = valid();
    v.register.number = 0;
    expect(
      await send({ opId: newUuidV7(), type: 'setup.createStore', v: 1, payload: v }),
    ).toMatchObject({
      status: 'rejected',
      error: { code: 'VALIDATION' },
    });
    expect(readMachineConfig(dataDir)).toBeNull();
  });

  it('lists the owner on the sign-in screen after a restart (AC-105)', async () => {
    const first = await boot();
    await first.send({ opId: newUuidV7(), type: 'setup.createStore', v: 1, payload: valid() });
    await first.host.stop();
    const second = await boot(first.dataDir);
    expect(await second.send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: { mode: 'ready' },
    });
    expect(await second.send({ type: 'auth.listUsers', v: 1, payload: {} })).toEqual({
      status: 'ok',
      result: [
        {
          userId: expect.any(String),
          displayName: 'Nena Santos',
          role: 'owner',
          secretKind: 'password',
        },
      ],
    });
  });
});
