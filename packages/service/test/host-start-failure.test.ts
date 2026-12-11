// Phase 5 code review, findings 7 and 9: the store opened, but its runtime could not start. The
// reason follows the error (busy, unwritable, or a general start failure), the error is recorded, and
// after an upgrade the screen data names the safety copy instead of claiming nothing changed.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { MIGRATIONS } from '@tindahanpos/store-sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadFixtureStore } from '../../../tools/fixtures/load.ts';
import type * as Runtime from '../src/runtime.ts';
import { tempDir } from './helpers.ts';
import { boot } from './host-harness.ts';

const failure = vi.hoisted(() => ({ next: null as Error | null }));

vi.mock('../src/runtime.ts', async (importOriginal) => {
  const real = await importOriginal<typeof Runtime>();
  return {
    ...real,
    createStoreRuntime: (...args: Parameters<typeof real.createStoreRuntime>) => {
      const e = failure.next;
      if (e) throw e;
      return real.createStoreRuntime(...args);
    },
  };
});

afterEach(() => {
  failure.next = null;
});

function store(version: 'v1' | 'latest') {
  const root = tempDir();
  const tmp = path.join(tempDir(), 'store.db');
  const { storeId } = loadFixtureStore(tmp, {
    seed: 3,
    auditEntries: 200,
    endUtc: '2026-12-01T00:00:00.000Z',
    ...(version === 'v1' ? { migrations: MIGRATIONS.slice(0, 1) } : {}),
  });
  const dir = path.join(root, 'stores', storeId);
  mkdirSync(dir, { recursive: true });
  copyFileSync(tmp, path.join(dir, 'store.db'));
  mkdirSync(path.join(root, 'config'), { recursive: true });
  writeFileSync(
    path.join(root, 'config', 'machine.json'),
    JSON.stringify({ activeStoreId: storeId }),
  );
  return root;
}

const sqliteError = (code: string) =>
  Object.assign(new Error('synthetic'), { name: 'SqliteError', code });
const machineEvents = (root: string): string[] =>
  readFileSync(path.join(root, 'machine-audit.log'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => (JSON.parse(l) as { event: string }).event);

const lastMachineEntry = (root: string) =>
  JSON.parse(
    readFileSync(path.join(root, 'machine-audit.log'), 'utf8').trim().split('\n').at(-1) ?? '{}',
  ) as { event: string; detail: Record<string, unknown> };

describe('the store opened but its runtime did not start', () => {
  it('a busy store is reported as busy, with the error recorded', async () => {
    const root = store('latest');
    failure.next = sqliteError('SQLITE_BUSY');
    const { send } = await boot(root);
    expect(await send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: { mode: 'recovery', problem: { reason: 'busy' } },
    });
    expect(lastMachineEntry(root)).toMatchObject({
      event: 'recovery_mode.entered',
      detail: { reason: 'busy', errorName: 'SqliteError', errorCode: 'SQLITE_BUSY' },
    });
  });

  it('a read-only store is reported as unwritable', async () => {
    const root = store('latest');
    failure.next = sqliteError('SQLITE_READONLY');
    const { send } = await boot(root);
    expect(await send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: { mode: 'recovery', problem: { reason: 'unwritable' } },
    });
  });

  it('a full disk and a damaged file are named as such, not as an app fault', async () => {
    for (const [code, reason] of [
      ['SQLITE_FULL', 'diskFull'],
      ['SQLITE_CORRUPT', 'integrity'],
      ['SQLITE_IOERR_WRITE', 'unreadable'],
    ] as const) {
      const root = store('latest');
      failure.next = sqliteError(code);
      const { send } = await boot(root);
      expect(await send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
        result: { mode: 'recovery', problem: { reason } },
      });
      // A damaged file is also recorded as integrity.failed (FR-030 "integrity-check results").
      const events = machineEvents(root);
      expect(events.includes('integrity.failed')).toBe(reason === 'integrity');
    }
  });

  it('after an upgrade: startFailed, naming the versions and the safety copy', async () => {
    const root = store('v1');
    failure.next = new Error('runtime could not start');
    const { send } = await boot(root);
    const status = await send({ type: 'app.status', v: 1, payload: {} });
    expect(status).toMatchObject({
      result: {
        mode: 'recovery',
        schemaVersion: MIGRATIONS.length,
        problem: { reason: 'startFailed', fromVersion: 1, toVersion: MIGRATIONS.length },
      },
    });
    const problem = status.result?.['problem'] as { snapshotPath?: string };
    expect(problem.snapshotPath).toMatch(
      new RegExp(`pre-migration-1-${MIGRATIONS.length}-\\d{8}T\\d{6}Z\\.db$`),
    );
    expect(lastMachineEntry(root)).toMatchObject({
      detail: { reason: 'startFailed', errorName: 'Error', snapshotPath: problem.snapshotPath },
    });
  });
});
