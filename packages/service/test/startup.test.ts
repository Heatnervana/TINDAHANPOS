// T045, T047, T049: the startup sequence (architecture §6.2; spec US6). Every outcome decided before
// the migration leaves the store file and its WAL byte-identical (review 12: the WAL is checked too,
// since a write there would not show in store.db). A failed migration leaves the data at the old
// version; closing may merge a WAL left by the last run into the file (review 11).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { userInfo } from 'node:os';
import path from 'node:path';
import { newUuidV7 } from '@tindahanpos/contracts';
import {
  MIGRATIONS,
  openStore,
  tableCounts,
  verifyChain,
  type Migration,
} from '@tindahanpos/store-sqlite';
import { describe, expect, it } from 'vitest';
import { loadFixtureStore } from '../../../tools/fixtures/load.ts';
import {
  pruneSnapshots,
  startStore,
  upgradeNeededBytes,
  verifyMachineAudit,
  type StartOptions,
} from '../src/index.ts';
import { checkChainAtStart } from '../src/startup.ts';
import { onCleanup, tempDir } from './helpers.ts';
import { boot } from './host-harness.ts';
import { fakeClock } from './store-fixture.ts';

const DATASET = { seed: 7, auditEntries: 1500, endUtc: '2026-12-01T00:00:00.000Z' };
const GB = 1024 ** 3;

const sha = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
/** The store file and its WAL (an empty or missing WAL counts as none). */
const hashOf = (file: string) => {
  const wal = `${file}-wal`;
  return `${sha(file)}:${existsSync(wal) && statSync(wal).size > 0 ? sha(wal) : '-'}`;
};

/** A real store at schema version 1 (the release before this one), under <root>/stores/<id>/. */
function v1Store(root = tempDir()) {
  const tmp = path.join(tempDir(), 'store.db');
  const { storeId } = loadFixtureStore(tmp, { ...DATASET, migrations: MIGRATIONS.slice(0, 1) });
  const dir = path.join(root, 'stores', storeId);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'store.db');
  writeFileSync(file, readFileSync(tmp));
  mkdirSync(path.join(root, 'config'), { recursive: true });
  writeFileSync(
    path.join(root, 'config', 'machine.json'),
    JSON.stringify({ activeStoreId: storeId }),
  );
  return { root, storeId, dir, file };
}

function options(extra: Partial<StartOptions> = {}): StartOptions {
  return {
    kind: 'real',
    appVersion: '0.2.0+test',
    clock: fakeClock(),
    freeBytes: () => 50 * GB,
    ...extra,
  };
}

async function start(file: string, extra: Partial<StartOptions> = {}) {
  const outcome = await startStore(file, options(extra));
  if (outcome.kind === 'ready') onCleanup(() => outcome.db.close());
  return outcome;
}

const broken: Migration = {
  version: MIGRATIONS.length + 1,
  name: '9999_broken.sql',
  sql: 'CREATE TABLE half_done (id INTEGER PRIMARY KEY); SELECT * FROM no_such_table;',
  checksum: 'c'.repeat(64),
};

describe('upgrade at startup (AC-601, T049)', () => {
  it('snapshots, verifies, migrates in one unit, records it, and opens', async () => {
    const { file, dir } = v1Store();
    const before = openStore(file, { readonly: true });
    const counts = tableCounts(before);
    before.close();

    const outcome = await start(file);
    if (outcome.kind !== 'ready') throw new Error(JSON.stringify(outcome));
    const { db, upgraded } = outcome;
    expect(outcome.schemaVersion).toBe(MIGRATIONS.length);
    expect(upgraded).toMatchObject({ fromVersion: 1, toVersion: MIGRATIONS.length });
    const snapshot = upgraded?.snapshotPath ?? '';
    expect(path.dirname(snapshot)).toBe(path.join(dir, 'snapshots'));
    expect(path.basename(snapshot)).toMatch(
      new RegExp(`^pre-migration-1-${MIGRATIONS.length}-\\d{8}T\\d{6}Z\\.db$`),
    );

    // The snapshot is complete and still at the old version.
    const snap = openStore(snapshot, { readonly: true });
    expect(snap.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(snap.pragma('user_version', { simple: true })).toBe(1);
    expect(tableCounts(snap)).toEqual(counts);
    snap.close();

    expect(db.prepare('SELECT kind, path, verified, size_bytes FROM backup_record').all()).toEqual([
      { kind: 'pre_migration', path: snapshot, verified: 1, size_bytes: statSync(snapshot).size },
    ]);
    const detail = db.prepare('SELECT detail_json FROM backup_record').get() as {
      detail_json: string;
    };
    expect(JSON.parse(detail.detail_json)).toEqual({
      fromVersion: 1,
      toVersion: MIGRATIONS.length,
      counts,
    });
    expect(
      db.prepare('SELECT snapshot_path FROM schema_migration WHERE version = 2').get(),
    ).toEqual({ snapshot_path: snapshot });
    const upgradedEntries = db
      .prepare("SELECT detail_json FROM audit_entry WHERE event = 'schema.upgraded'")
      .all() as Array<{ detail_json: string }>;
    expect(upgradedEntries).toHaveLength(1);
    expect(JSON.parse(upgradedEntries[0]?.detail_json ?? '{}')).toMatchObject({
      fromVersion: 1,
      toVersion: MIGRATIONS.length,
      appVersion: '0.2.0+test',
    });
    expect(tableCounts(db)['app_user']).toBe(counts['app_user']);
    expect(tableCounts(db)['audit_entry']).toBe((counts['audit_entry'] ?? 0) + 1);
    expect(verifyChain(db)).toMatchObject({ ok: true });
  });

  it('a store already at this version opens without a snapshot', async () => {
    const { file, dir } = v1Store();
    const first = await start(file);
    if (first.kind === 'ready') first.db.close();
    const again = await start(file);
    expect(again).toMatchObject({ kind: 'ready', upgraded: null });
    expect(readdirSync(path.join(dir, 'snapshots'))).toHaveLength(1);
  });

  it('a failed migration leaves version 1 byte-identical and names the snapshot (AC-602)', async () => {
    const { file } = v1Store();
    const hash = hashOf(file);
    const outcome = await start(file, { migrations: [...MIGRATIONS, broken] });
    expect(outcome).toMatchObject({
      kind: 'upgradeFailed',
      schemaVersion: 1,
      problem: { reason: 'migration', fromVersion: 1, toVersion: MIGRATIONS.length + 1 },
    });
    const snapshot = outcome.kind === 'upgradeFailed' ? outcome.problem.snapshotPath : undefined;
    expect(snapshot && existsSync(snapshot)).toBe(true);
    expect(hashOf(file)).toBe(hash);
  });

  it('not enough room for the snapshot: nothing is written, and the shortfall is given (R-9)', async () => {
    const { file, dir } = v1Store();
    const hash = hashOf(file);
    const size = statSync(file).size;
    const outcome = await start(file, { freeBytes: () => size }); // needs ≥ 2.2 × the store
    expect(outcome).toMatchObject({ kind: 'upgradeFailed', problem: { reason: 'diskSpace' } });
    const needed = outcome.kind === 'upgradeFailed' ? outcome.problem.freeBytesNeeded : 0;
    expect(needed).toBe(upgradeNeededBytes(size) - size);
    expect(existsSync(path.join(dir, 'snapshots'))).toBe(false);
    expect(hashOf(file)).toBe(hash);
  });

  it('a snapshot that cannot be written stops the upgrade (data at version 1)', async () => {
    const { file, dir } = v1Store();
    writeFileSync(path.join(dir, 'snapshots'), 'a file where the folder should be');
    const hash = hashOf(file);
    expect(await start(file)).toMatchObject({
      kind: 'upgradeFailed',
      problem: { reason: 'snapshot' },
    });
    expect(hashOf(file)).toBe(hash);
  });

  it('removes partial snapshots a crash left behind', async () => {
    const { file, dir } = v1Store();
    mkdirSync(path.join(dir, 'snapshots'));
    writeFileSync(
      path.join(dir, 'snapshots', '.pre-migration-1-2-20261201T000000Z.db.partial'),
      'x',
    );
    await start(file);
    expect(readdirSync(path.join(dir, 'snapshots')).filter((f) => f.endsWith('.partial'))).toEqual(
      [],
    );
  });
});

describe('stores that must not be opened (AC-603, AC-604)', () => {
  it('newer than this app: refused, unchanged', async () => {
    const { file } = v1Store();
    const db = openStore(file);
    db.pragma('user_version = 99');
    db.close();
    const hash = hashOf(file);
    expect(await start(file)).toMatchObject({
      kind: 'refused',
      schemaVersion: 99,
      problem: { reason: 'newerSchema' },
    });
    expect(hashOf(file)).toBe(hash);
  });

  it('a changed migration checksum: recovery, unchanged', async () => {
    const { file } = v1Store();
    const db = openStore(file);
    db.prepare("UPDATE schema_migration SET checksum = 'x'").run();
    db.close();
    const hash = hashOf(file);
    expect(await start(file)).toMatchObject({ kind: 'recovery', problem: { reason: 'checksum' } });
    expect(hashOf(file)).toBe(hash);
  });

  it('not a database: recovery, unchanged', async () => {
    const { file } = v1Store();
    writeFileSync(file, 'not a database '.repeat(500));
    const hash = hashOf(file);
    expect(await start(file)).toMatchObject({
      kind: 'recovery',
      problem: { reason: 'unreadable' },
    });
    expect(hashOf(file)).toBe(hash);
  });

  it('a damaged page: recovery, and the damaged file is never overwritten', async () => {
    const { file } = v1Store();
    const bytes = readFileSync(file);
    const pageSize = bytes.readUInt16BE(16);
    // Scramble a page in the middle of the audit table (not the header page).
    const page = Math.floor(bytes.length / pageSize / 2);
    for (let i = 0; i < pageSize; i += 7) bytes[page * pageSize + i] = (i * 31) & 0xff;
    writeFileSync(file, bytes);
    const hash = hashOf(file);
    const outcome = await start(file);
    expect(outcome.kind).toBe('recovery');
    expect(
      outcome.kind === 'recovery' && ['integrity', 'unreadable'].includes(outcome.problem.reason),
    ).toBe(true);
    expect(hashOf(file)).toBe(hash);
  });

  it('a read-only store file: recovery (unwritable), unchanged', async () => {
    const { file } = v1Store();
    chmodSync(file, 0o444);
    onCleanup(() => chmodSync(file, 0o666));
    const hash = hashOf(file);
    expect(await start(file)).toMatchObject({
      kind: 'recovery',
      problem: { reason: 'unwritable' },
    });
    expect(hashOf(file)).toBe(hash);
  });

  it.runIf(process.platform === 'win32')(
    'a store folder the Windows user cannot write to: recovery (unwritable)',
    async () => {
      const { file, dir } = v1Store();
      const who = userInfo().username;
      execFileSync('icacls', [dir, '/deny', `${who}:(W,D,AD,WD)`], { stdio: 'ignore' });
      onCleanup(() => execFileSync('icacls', [dir, '/remove:d', who], { stdio: 'ignore' }));
      const hash = hashOf(file);
      expect(await start(file)).toMatchObject({
        kind: 'recovery',
        problem: { reason: 'unwritable' },
      });
      expect(hashOf(file)).toBe(hash);
    },
  );

  it('a missing store file: recovery', async () => {
    expect(await start(path.join(tempDir(), 'nope', 'store.db'))).toMatchObject({
      kind: 'recovery',
      problem: { reason: 'storeMissing' },
    });
  });
});

describe('snapshot retention (FR-045)', () => {
  it('keeps the 3 newest snapshots and never the partial ones', () => {
    const dir = tempDir();
    const names = [
      'pre-migration-1-2-20261201T000000Z.db',
      'pre-migration-2-3-20261202T000000Z.db',
      'pre-migration-3-4-20261203T000000Z.db',
      'pre-migration-4-5-20261204T000000Z.db',
      'pre-migration-5-6-20261205T000000Z.db',
      'notes.txt',
    ];
    for (const n of names) writeFileSync(path.join(dir, n), 'x');
    expect(pruneSnapshots(dir, 3).sort()).toEqual([
      'pre-migration-1-2-20261201T000000Z.db',
      'pre-migration-2-3-20261202T000000Z.db',
    ]);
    expect(readdirSync(dir).sort()).toEqual([
      'notes.txt',
      'pre-migration-3-4-20261203T000000Z.db',
      'pre-migration-4-5-20261204T000000Z.db',
      'pre-migration-5-6-20261205T000000Z.db',
    ]);
    expect(pruneSnapshots(dir, 0)).toEqual([
      'pre-migration-3-4-20261203T000000Z.db',
      'pre-migration-4-5-20261204T000000Z.db',
    ]); // the newest is never deleted, whatever the setting
  });
});

describe('through the service host (T048, T051)', () => {
  const machineLog = (root: string) =>
    readFileSync(path.join(root, 'machine-audit.log'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { event: string; detail: Record<string, unknown> });

  it('upgrades a version-1 store and opens it ready', async () => {
    const { root, storeId } = v1Store();
    const { send } = await boot(root);
    expect(await send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: { mode: 'ready', schemaVersion: MIGRATIONS.length, store: { storeId } },
    });
    expect(machineLog(root).map((e) => e.event)).toEqual(['service.restarted']);
  });

  it('a damaged store: recovery mode with the reason, gated commands, machine-audit entry', async () => {
    const { root, file } = v1Store();
    writeFileSync(file, 'not a database '.repeat(500));
    const { send } = await boot(root);
    expect(await send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: { mode: 'recovery', problem: { reason: 'unreadable', storeFile: file } },
    });
    expect(await send({ type: 'auth.listUsers', v: 1, payload: {} })).toMatchObject({
      error: { code: 'NOT_ALLOWED_IN_MODE' },
    });
    expect(machineLog(root).map((e) => [e.event, e.detail['reason']])).toEqual([
      ['service.restarted', undefined],
      ['recovery_mode.entered', 'unreadable'],
    ]);
    expect(verifyMachineAudit(path.join(root, 'machine-audit.log'))).toMatchObject({ ok: true });
  });

  it('a newer store: refused mode', async () => {
    const { root, file } = v1Store();
    const db = openStore(file);
    db.pragma('user_version = 99');
    db.close();
    const { send } = await boot(root);
    expect(await send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: { mode: 'refused', schemaVersion: 99, problem: { reason: 'newerSchema' } },
    });
  });

  it('an unreadable machine.json: recovery with the reason, in the machine audit', async () => {
    const root = tempDir();
    mkdirSync(path.join(root, 'config'), { recursive: true });
    writeFileSync(path.join(root, 'config', 'machine.json'), '{ not json');
    const { send } = await boot(root);
    expect(await send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: { mode: 'recovery', problem: { reason: 'configUnreadable' } },
    });
    expect(machineLog(root).at(-1)).toMatchObject({
      event: 'recovery_mode.entered',
      detail: { reason: 'configUnreadable' },
    });
  });

  it('a failed upgrade: upgradeFailed with the snapshot, in the machine audit', async () => {
    const { root, file } = v1Store();
    // Make migration 0002 fail: the column it adds already exists.
    const db = openStore(file);
    db.exec('ALTER TABLE operation_result ADD COLUMN actor_user_id TEXT');
    db.close();
    const { send } = await boot(root);
    const status = await send({ type: 'app.status', v: 1, payload: {} });
    expect(status).toMatchObject({
      result: {
        mode: 'upgradeFailed',
        schemaVersion: 1,
        problem: { reason: 'migration', fromVersion: 1, toVersion: MIGRATIONS.length },
      },
    });
    const snapshot = (status.result?.['problem'] as { snapshotPath: string }).snapshotPath;
    expect(existsSync(snapshot)).toBe(true);
    expect(machineLog(root).at(-1)).toMatchObject({
      event: 'schema.upgrade_failed',
      detail: { reason: 'migration', fromVersion: 1, snapshotPath: snapshot },
    });
  });

  it('a store created by setup opens ready in the same turn (no snapshot needed)', async () => {
    const { send } = await boot(tempDir());
    const created = await send({
      opId: newUuidV7(),
      type: 'setup.createStore',
      v: 1,
      payload: {
        business: { name: 'New Store', address: 'Somewhere' },
        register: { name: 'Counter 1', number: 1 },
        owner: { displayName: 'Owner', username: 'owner1', password: 'owner-pass-1' },
      },
    });
    expect(created).toMatchObject({ status: 'ok' });
    expect(await send({ type: 'auth.listUsers', v: 1, payload: {} })).toMatchObject({
      status: 'ok',
    });
  });
});

// T071 review (F1): a chain that cannot be read is not a chain that passed. Before, a throw became
// "no result", which app.status and the last-checked time treated as a pass, with no warning.
describe('audit chain check at start', () => {
  it('counts a chain it cannot read as failed from the first entry (AC-403), without stopping the start', () => {
    const unreadable = {
      prepare() {
        throw new Error('disk I/O error');
      },
    } as unknown as Parameters<typeof checkChainAtStart>[0];
    expect(checkChainAtStart(unreadable)).toEqual({ ok: false, lastSeq: 0, firstBadSeq: 1 });
  });
});
