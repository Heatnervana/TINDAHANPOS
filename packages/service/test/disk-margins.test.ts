// T047: disk margins through the whole service, with a stubbed free-space reading (AC-606, FR-043;
// research R-9). The margins themselves are unit-tested in disk.test.ts; the snapshot margin at
// startup is in startup.test.ts. The real nearly-full drive (VHD) run is ENV-A.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { newUuidV7 } from '@tindahanpos/contracts';
import { openStore } from '@tindahanpos/store-sqlite';
import { describe, expect, it } from 'vitest';
import { tempDir } from './helpers.ts';
import { boot } from './host-harness.ts';

const MB = 1024 * 1024;
const GB = 1024 * MB;
const setupPayload = {
  business: { name: 'Disk Store', address: 'Somewhere' },
  register: { name: 'Counter 1', number: 1 },
  owner: { displayName: 'Owner', username: 'owner1', password: 'owner-pass-1' },
};

describe('disk margins in the running service (AC-606)', () => {
  it('critical at start: reported at once, and setup is refused without creating anything', async () => {
    const root = tempDir();
    const { send, events } = await boot(root, { freeBytes: () => 50 * MB });
    expect(await send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: { mode: 'noStore', diskState: 'critical' },
    });
    await expect
      .poll(() => events)
      .toContainEqual({
        type: 'disk.state',
        data: { state: 'critical' },
      });
    expect(
      await send({ opId: newUuidV7(), type: 'setup.createStore', v: 1, payload: setupPayload }),
    ).toMatchObject({ status: 'rejected', error: { code: 'DISK_CRITICAL', retryable: true } });
    expect(existsSync(path.join(root, 'stores'))).toBe(false);
    expect(existsSync(path.join(root, 'config', 'machine.json'))).toBe(false);
  });

  it('below the warning margin: warns persistently, but writes still go through', async () => {
    const { send, events } = await boot(tempDir(), { freeBytes: () => 400 * MB });
    await expect
      .poll(() => events)
      .toContainEqual({
        type: 'disk.state',
        data: { state: 'warning' },
      });
    expect(
      await send({ opId: newUuidV7(), type: 'setup.createStore', v: 1, payload: setupPayload }),
    ).toMatchObject({ status: 'ok' });
    expect(await send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: { mode: 'ready', diskState: 'warning' },
    });
  });

  it('when the disk fills while open, a write is refused before it starts and leaves no rows', async () => {
    let free = 50 * GB;
    let now = Date.parse('2026-12-10T01:00:00.000Z');
    const root = tempDir();
    const { send } = await boot(root, { freeBytes: () => free, nowMs: () => now });
    const created = await send({
      opId: newUuidV7(),
      type: 'setup.createStore',
      v: 1,
      payload: setupPayload,
    });
    const storeId = (created.result as { storeId: string }).storeId;
    const users = await send({ type: 'auth.listUsers', v: 1, payload: {} });
    const ownerId = (users.result as unknown as Array<{ userId: string }>)[0]?.userId;
    const db = openStore(path.join(root, 'stores', storeId, 'store.db'), { readonly: true });
    const rows = () =>
      db
        .prepare(
          `SELECT (SELECT count(*) FROM audit_entry) AS audit, (SELECT count(*) FROM session) AS sessions,
             (SELECT count(*) FROM operation_result) AS ops`,
        )
        .get();
    const before = rows();

    free = 50 * MB;
    now += 11_000; // past the 10 s free-space cache
    const opId = newUuidV7();
    const signIn = {
      opId,
      type: 'auth.signIn',
      v: 1,
      payload: { userId: ownerId, secret: 'owner-pass-1' },
    };
    expect(await send(signIn)).toMatchObject({
      status: 'rejected',
      error: { code: 'DISK_CRITICAL', retryable: true },
    });
    expect(rows()).toEqual(before);
    expect(await send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: { diskState: 'critical' },
    });

    // Space freed: the same request now succeeds, once.
    free = 50 * GB;
    now += 11_000;
    expect(await send(signIn)).toMatchObject({ status: 'ok' });
    db.close();
  });
});
