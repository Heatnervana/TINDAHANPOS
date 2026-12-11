// T032: app.status modes noStore / ready / training / recovery / upgradeFailed (data-model.md states).
// The full startup sequence (integrity check, audit chain, snapshot) is T048.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { newUuidV7 } from '@tindahanpos/contracts';
import { systemClock } from '@tindahanpos/domain';
import { MIGRATIONS, openStore } from '@tindahanpos/store-sqlite';
import { describe, expect, it } from 'vitest';
import { createStore } from '../src/index.ts';
import { tempDir } from './helpers.ts';
import { boot } from './host-harness.ts';

const setupPayload = {
  business: { name: 'Status Store', address: 'Somewhere' },
  register: { name: 'Counter 1', number: 1 },
  owner: { displayName: 'Owner', username: 'owner1', password: 'owner-pass-1' },
};

function storeWith(prepare: (file: string) => void) {
  const root = tempDir();
  const storeId = newUuidV7();
  const dir = path.join(root, 'stores', storeId);
  mkdirSync(dir, { recursive: true });
  prepare(path.join(dir, 'store.db'));
  mkdirSync(path.join(root, 'config'), { recursive: true });
  writeFileSync(
    path.join(root, 'config', 'machine.json'),
    JSON.stringify({ activeStoreId: storeId }),
  );
  return root;
}

async function modeOf(root: string) {
  const { send } = await boot(root);
  const status = await send({ type: 'app.status', v: 1, payload: {} });
  return { status, send };
}

describe('app.status modes', () => {
  it('noStore on a fresh PC', async () => {
    expect((await modeOf(tempDir())).status).toMatchObject({
      result: { mode: 'noStore', schemaVersion: null },
    });
  });

  it('ready for an existing store after a restart (AC-105)', async () => {
    const root = tempDir();
    const { storeId } = createStore(
      { root, appVersion: 't', clock: systemClock },
      newUuidV7(),
      setupPayload,
    );
    expect((await modeOf(root)).status).toMatchObject({
      status: 'ok',
      result: {
        mode: 'ready',
        store: { storeId, kind: 'real', businessName: 'Status Store' },
        schemaVersion: MIGRATIONS.length,
      },
    });
  });

  it('recovery when the store file is not a database, and only status queries are allowed', async () => {
    const root = storeWith((file) => writeFileSync(file, 'this is not sqlite'.repeat(100)));
    const { status, send } = await modeOf(root);
    expect(status).toMatchObject({ result: { mode: 'recovery' } });
    expect(await send({ type: 'auth.listUsers', v: 1, payload: {} })).toMatchObject({
      error: { code: 'NOT_ALLOWED_IN_MODE' },
    });
    expect(
      await send({ opId: newUuidV7(), type: 'setup.createStore', v: 1, payload: setupPayload }),
    ).toMatchObject({
      error: { code: 'NOT_ALLOWED_IN_MODE' },
    });
  });

  it('recovery when machine.json is unreadable', async () => {
    const root = tempDir();
    mkdirSync(path.join(root, 'config'), { recursive: true });
    writeFileSync(path.join(root, 'config', 'machine.json'), '{ not json');
    expect((await modeOf(root)).status).toMatchObject({ result: { mode: 'recovery' } });
  });

  it('refused when the store was written by a newer app (FR-042)', async () => {
    const root = tempDir();
    const { storeId } = createStore(
      { root, appVersion: 't', clock: systemClock },
      newUuidV7(),
      setupPayload,
    );
    const db = openStore(path.join(root, 'stores', storeId, 'store.db'));
    db.pragma('user_version = 99');
    db.close();
    expect((await modeOf(root)).status).toMatchObject({
      result: { mode: 'refused', problem: { reason: 'newerSchema' } },
    });
  });

  it('a version-0 file is not a store: recovery, and its data is left as it was', async () => {
    const root = storeWith((file) => {
      const db = openStore(file);
      db.exec("CREATE TABLE store_meta (legacy TEXT); INSERT INTO store_meta VALUES ('keep me');");
      db.close();
    });
    expect((await modeOf(root)).status).toMatchObject({
      result: { mode: 'recovery', problem: { reason: 'unreadable' } },
    });
    const storeId = (
      JSON.parse(readFileSync(path.join(root, 'config', 'machine.json'), 'utf8')) as {
        activeStoreId: string;
      }
    ).activeStoreId;
    const db = openStore(path.join(root, 'stores', storeId, 'store.db'), { readonly: true });
    expect(db.prepare('SELECT legacy FROM store_meta').all()).toEqual([{ legacy: 'keep me' }]);
    expect(db.pragma('user_version', { simple: true })).toBe(0);
    db.close();
  });
});
