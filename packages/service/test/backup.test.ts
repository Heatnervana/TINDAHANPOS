// T060 / US7: backup.now through the service. A verified copy in the chosen folder, recorded in
// backup_record and the audit (AC-701); refusals leave no file and say what to do (AC-702); a cashier
// is refused (AC-703); a retry with the same opId does not copy again.
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { newUuidV7 } from '@tindahanpos/contracts';
import { openStore, tableCounts } from '@tindahanpos/store-sqlite';
import { describe, expect, it } from 'vitest';
import { createStoreRuntime, openTrainingStore } from '../src/index.ts';
import { onCleanup, tempDir } from './helpers.ts';
import { fakeClock, PASSWORDS, PINS, realStore } from './store-fixture.ts';

type Result = { path: string; sizeBytes: number; verified: true };

function setup() {
  const fx = realStore();
  const ids = fx.staff();
  const manager = fx.signIn(ids.manager, PASSWORDS.manager);
  const backup = (destinationDir: string, token = manager, webContentsId = 1) =>
    fx.w('backup.now', { destinationDir }, token, webContentsId);
  return { fx, ids, manager, backup };
}

describe('back up now (AC-701)', () => {
  it('writes a verified copy, records it and audits it; the window gets path and size', () => {
    const { fx, ids, backup } = setup();
    const dir = tempDir();
    const res = backup(dir);
    expect(res).toMatchObject({ status: 'ok', result: { verified: true } });
    const { path: file, sizeBytes } = res.result as Result;
    expect(path.dirname(file)).toBe(dir);
    expect(path.basename(file)).toMatch(/^tindahanpos-backup-\d{8}-\d{6}\.db$/);
    expect(readdirSync(dir)).toEqual([path.basename(file)]);
    expect(sizeBytes).toBeGreaterThan(0);

    const copy = openStore(file, { readonly: true });
    onCleanup(() => copy.close());
    expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
    // The copy is the store before the command's own record and audit entry.
    expect(tableCounts(copy)['app_user']).toBe(tableCounts(fx.db)['app_user']);

    const record = fx.db
      .prepare(
        "SELECT kind, path, size_bytes, verified, detail_json FROM backup_record WHERE kind = 'manual'",
      )
      .get() as {
      kind: string;
      path: string;
      size_bytes: number;
      verified: number;
      detail_json: string;
    };
    expect(record).toMatchObject({
      kind: 'manual',
      path: file,
      size_bytes: sizeBytes,
      verified: 1,
    });
    expect(JSON.parse(record.detail_json)).toMatchObject({ counts: expect.any(Object) as unknown });
    expect(fx.lastAudit()).toMatchObject({ event: 'backup.created', actor_user_id: ids.manager });
    expect(JSON.parse(fx.lastAudit()!.detail_json)).toMatchObject({ sizeBytes });
  });

  it('a retry with the same opId returns the stored result and copies nothing again', () => {
    const { fx, manager } = setup();
    const dir = tempDir();
    const request = {
      opId: newUuidV7(),
      type: 'backup.now',
      v: 1,
      payload: { destinationDir: dir },
      session: manager,
    };
    const first = fx.send(request);
    expect(first).toMatchObject({ status: 'ok' });
    expect(fx.send(request)).toEqual(first);
    expect(readdirSync(dir)).toHaveLength(1);
    expect(fx.audit().filter((a) => a.event === 'backup.created')).toHaveLength(1);
  });

  it('a training store backup is named TRAINING-…', () => {
    const root = tempDir();
    const deps = { root, appVersion: '0.1.0+test', clock: fakeClock() };
    const opened = openTrainingStore(deps);
    const db = openStore(path.join(root, 'training', opened.storeId, 'store.db'));
    const runtime = createStoreRuntime({ db, kind: 'training', deps });
    onCleanup(() => {
      runtime.close();
      db.close();
    });
    const owner = opened.demoAccounts.find((a) => a.role === 'owner')!;
    const send = (type: string, payload: unknown, session?: string) =>
      runtime.dispatch(
        { opId: newUuidV7(), type, v: 1, payload, ...(session ? { session } : {}) },
        { webContentsId: 1 },
      ) as { status: string; result?: unknown };
    const signed = send('auth.signIn', { userId: owner.userId, secret: owner.demoSecret });
    const token = (signed.result as { session: { token: string } }).session.token;
    const dir = tempDir();
    const res = send('backup.now', { destinationDir: dir }, token);
    expect(path.basename((res.result as Result).path)).toMatch(/^TRAINING-tindahanpos-backup-/);
  });
});

describe('refusals leave no file and say what to do (AC-702)', () => {
  it('a missing folder → DEST_UNWRITABLE, audited backup.failed, store unaffected', () => {
    const { fx, manager, backup } = setup();
    const missing = path.join(tempDir(), 'unplugged-usb');
    expect(backup(missing)).toMatchObject({ error: { code: 'DEST_UNWRITABLE' } });
    expect(existsSync(missing)).toBe(false);
    expect(fx.lastAudit()).toMatchObject({ event: 'backup.failed', result: 'failed' });
    expect(
      fx.db.prepare("SELECT count(*) AS n FROM backup_record WHERE kind = 'manual'").get(),
    ).toEqual({ n: 0 });
    expect(fx.w('settings.update', { idleLockMinutes: 6 }, manager)).toMatchObject({
      status: 'ok',
    });
  });

  it('a full destination → DEST_FULL, nothing written', () => {
    const { fx } = setup();
    const full = createStoreRuntime({
      db: fx.db,
      kind: 'real',
      deps: { root: fx.root, appVersion: '0.1.0+test', clock: fx.clock, freeBytesAt: () => 1024 },
    });
    const dir = tempDir();
    // Sessions belong to a runtime: sign in on this one.
    const token = (
      full.dispatch(
        {
          opId: newUuidV7(),
          type: 'auth.signIn',
          v: 1,
          payload: { userId: fx.ownerId, secret: 'owner-pass-1' },
        },
        { webContentsId: 5 },
      ) as { result: { session: { token: string } } }
    ).result.session.token;
    const refused = full.dispatch(
      {
        opId: newUuidV7(),
        type: 'backup.now',
        v: 1,
        payload: { destinationDir: dir },
        session: token,
      },
      { webContentsId: 5 },
    );
    expect(refused).toMatchObject({ error: { code: 'DEST_FULL' } });
    expect(readdirSync(dir)).toEqual([]);
    full.close();
  });

  it('a file where the folder should be → DEST_UNWRITABLE', () => {
    const { backup } = setup();
    const notDir = path.join(tempDir(), 'file');
    writeFileSync(notDir, 'x');
    expect(backup(notDir)).toMatchObject({ error: { code: 'DEST_UNWRITABLE' } });
  });
});

describe('roles (AC-703)', () => {
  it('a cashier is refused and the refusal is audited; nothing is written', () => {
    const { fx, ids, backup } = setup();
    const cashier = fx.signIn(ids.cashier, PINS.cashier, 2);
    const dir = tempDir();
    expect(backup(dir, cashier, 2)).toMatchObject({ error: { code: 'PERMISSION_DENIED' } });
    expect(readdirSync(dir)).toEqual([]);
    expect(fx.lastAudit()).toMatchObject({
      event: 'permission.denied',
      actor_user_id: ids.cashier,
    });
  });
});
