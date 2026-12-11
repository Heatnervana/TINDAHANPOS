// Phase 5 code review: one test (or more) per finding, numbered as in the review report
// (evidence/us6-data-safety.md § Code review). Real SQLite files, real service host.
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { newUuidV7 } from '@tindahanpos/contracts';
import { MIGRATIONS, openStore, type Db, type Migration } from '@tindahanpos/store-sqlite';
import { describe, expect, it } from 'vitest';
import { loadFixtureStore } from '../../../tools/fixtures/load.ts';
import {
  DiskMonitor,
  pruneSnapshots,
  startStore,
  upgradeNeededBytes,
  type StartOptions,
} from '../src/index.ts';
import { onCleanup, tempDir } from './helpers.ts';
import { boot } from './host-harness.ts';
import { startServiceHost, type FromHost } from '../src/index.ts';
import { fakeClock } from './store-fixture.ts';

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const DATASET = { seed: 11, auditEntries: 800, endUtc: '2026-12-01T00:00:00.000Z' };

/** The store file and its WAL: what a later open would read. */
function fileState(file: string): string {
  const h = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
  const wal = `${file}-wal`;
  const walPart = existsSync(wal) && readFileSync(wal).length > 0 ? h(wal) : '-';
  return `${h(file)}:${walPart}`;
}

function v1Store(root = tempDir()) {
  const tmp = path.join(tempDir(), 'store.db');
  const { storeId } = loadFixtureStore(tmp, { ...DATASET, migrations: MIGRATIONS.slice(0, 1) });
  const dir = path.join(root, 'stores', storeId);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'store.db');
  copyFileSync(tmp, file);
  mkdirSync(path.join(root, 'config'), { recursive: true });
  writeFileSync(
    path.join(root, 'config', 'machine.json'),
    JSON.stringify({ activeStoreId: storeId }),
  );
  return { root, storeId, dir, file, snapshots: path.join(dir, 'snapshots') };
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

/** Runs `change` on a store whose immutability triggers on store_meta are lifted meanwhile. */
function withStoreMetaUnlocked(file: string, change: (db: Db) => void): void {
  const db = openStore(file);
  const triggers = db
    .prepare(
      "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'store_meta'",
    )
    .all() as Array<{ name: string; sql: string }>;
  for (const t of triggers) db.exec(`DROP TRIGGER "${t.name}"`);
  change(db);
  for (const t of triggers) db.exec(t.sql);
  db.close();
}

describe('review 1: the snapshot just taken is never pruned', () => {
  it('survives even when the clock is behind older snapshots', async () => {
    const { file, snapshots } = v1Store();
    mkdirSync(snapshots);
    for (const stamp of ['20270101T000000Z', '20270201T000000Z', '20270301T000000Z']) {
      writeFileSync(path.join(snapshots, `pre-migration-0-1-${stamp}.db`), 'older');
    }
    const outcome = await start(file, { clock: fakeClock(Date.parse('2025-01-01T00:00:12Z')) });
    expect(outcome.kind).toBe('ready');
    const made = outcome.kind === 'ready' ? (outcome.upgraded?.snapshotPath ?? '') : '';
    expect(existsSync(made)).toBe(true);
    expect(readdirSync(snapshots)).toHaveLength(3);
    expect(readdirSync(snapshots)).toContain(path.basename(made));
  });

  it('orders by version before time, and a protected name is always kept', () => {
    const dir = tempDir();
    const names = [
      'pre-migration-1-2-20270101T000000Z.db',
      'pre-migration-2-3-20250101T000000Z.db', // newest by version, oldest by clock
      'pre-migration-0-1-20270601T000000Z.db',
    ];
    for (const n of names) writeFileSync(path.join(dir, n), 'x');
    expect(pruneSnapshots(dir, 1)).toEqual([
      'pre-migration-0-1-20270601T000000Z.db',
      'pre-migration-1-2-20270101T000000Z.db',
    ]);
    for (const n of names) writeFileSync(path.join(dir, n), 'x');
    expect(pruneSnapshots(dir, 1, 'pre-migration-0-1-20270601T000000Z.db')).toEqual([
      'pre-migration-1-2-20270101T000000Z.db',
    ]);
  });
});

describe('review 2: failed upgrades do not pile up snapshots', () => {
  it('keeps one copy per attempted upgrade, never a recorded one, and the next success cleans up', async () => {
    const { file, snapshots } = v1Store();
    mkdirSync(snapshots);
    const recorded = path.join(snapshots, 'pre-migration-0-1-20260101T000000Z.db');
    writeFileSync(recorded, 'an earlier, recorded snapshot');
    const db = openStore(file);
    db.prepare(
      `INSERT INTO backup_record (backup_id, kind, path, size_bytes, verified, detail_json, created_utc)
       VALUES (?, 'pre_migration', ?, 30, 1, '{}', '2026-01-01T00:00:00.000Z')`,
    ).run(newUuidV7(), recorded);
    db.close();

    const clock = fakeClock();
    let last = '';
    for (let i = 0; i < 4; i++) {
      clock.advance(60_000);
      const failed = await start(file, { clock, migrations: [...MIGRATIONS, broken] });
      expect(failed).toMatchObject({ kind: 'upgradeFailed', problem: { reason: 'migration' } });
      last = failed.kind === 'upgradeFailed' ? (failed.problem.snapshotPath ?? '') : '';
    }
    expect(readdirSync(snapshots).sort()).toEqual(
      [path.basename(recorded), path.basename(last)].sort(),
    );

    clock.advance(60_000);
    const ok = await start(file, { clock });
    expect(ok.kind).toBe('ready');
    const made = ok.kind === 'ready' ? (ok.upgraded?.snapshotPath ?? '') : '';
    expect(readdirSync(snapshots).sort()).toEqual(
      [path.basename(recorded), path.basename(made)].sort(),
    );
  });
});

describe('review 4: a store locked by another program is busy, not damaged', () => {
  it('reports busy and changes nothing', async () => {
    const { file } = v1Store();
    const other = openStore(file);
    other.pragma('locking_mode = EXCLUSIVE');
    other.exec('BEGIN EXCLUSIVE; CREATE TABLE zz_lock (x);');
    try {
      expect(await start(file)).toMatchObject({ kind: 'recovery', problem: { reason: 'busy' } });
    } finally {
      other.exec('ROLLBACK');
      other.close();
    }
    expect((await start(file)).kind).toBe('ready');
  }, 30_000);
});

describe('review 6: the free-space rule leaves the till above the critical margin', () => {
  it('after the snapshot and some growth, the disk is not critical', () => {
    for (const db of [1 * MB, 50 * MB, 1 * GB, 3 * GB]) {
      const needed = upgradeNeededBytes(db);
      expect(needed).toBeGreaterThanOrEqual(Math.ceil((db * 22) / 10)); // never below research R-9
      for (const growth of [0, Math.floor(Math.max(10 * MB, db / 10) / 3)]) {
        const after = new DiskMonitor({
          nowMs: () => 0,
          freeBytes: () => needed - db - growth,
          dbBytes: () => db + growth,
        });
        expect(after.state(), `db ${db}, growth ${growth}`).not.toBe('critical');
      }
    }
  });

  it('startup asks for exactly the shortfall of that rule, and proceeds when it is met', async () => {
    const a = v1Store();
    const size = readFileSync(a.file).length;
    const needed = upgradeNeededBytes(size);
    expect(await start(a.file, { freeBytes: () => needed - 1 })).toMatchObject({
      kind: 'upgradeFailed',
      problem: { reason: 'diskSpace', freeBytesNeeded: 1 },
    });
    expect((await start(a.file, { freeBytes: () => needed })).kind).toBe('ready');
  });

  it('the disk monitor uses the same rule', () => {
    const m = new DiskMonitor({ nowMs: () => 0, freeBytes: () => 0, dbBytes: () => 10 * MB });
    expect(m.snapshotShortfallBytes()).toBe(upgradeNeededBytes(10 * MB));
  });
});

describe('review 7 and 8: identity and version are checked before anything is written', () => {
  it('a store of the wrong kind is refused before the upgrade, unchanged, no snapshot', async () => {
    const { file, storeId, snapshots } = v1Store();
    withStoreMetaUnlocked(file, (db) =>
      db.prepare("UPDATE store_meta SET kind = 'training'").run(),
    );
    const before = fileState(file);
    expect(await start(file, { expectedStoreId: storeId })).toMatchObject({
      kind: 'recovery',
      problem: { reason: 'storeMismatch' },
    });
    expect(fileState(file)).toBe(before);
    expect(existsSync(snapshots)).toBe(false);
  });

  it('a store with another store id is refused, unchanged', async () => {
    const { file, snapshots } = v1Store();
    const before = fileState(file);
    expect(await start(file, { expectedStoreId: newUuidV7() })).toMatchObject({
      kind: 'recovery',
      problem: { reason: 'storeMismatch' },
    });
    expect(fileState(file)).toBe(before);
    expect(existsSync(snapshots)).toBe(false);
  });

  it('a store without its store_meta row is refused, unchanged', async () => {
    const { file, storeId } = v1Store();
    withStoreMetaUnlocked(file, (db) => db.prepare('DELETE FROM store_meta').run());
    const before = fileState(file);
    expect(await start(file, { expectedStoreId: storeId })).toMatchObject({
      kind: 'recovery',
      problem: { reason: 'storeMismatch' },
    });
    expect(fileState(file)).toBe(before);
  });

  it('an empty file or a version-0 database is not a store: unreadable, unchanged', async () => {
    for (const make of [
      (f: string) => writeFileSync(f, ''),
      (f: string) => {
        const db = openStore(f);
        db.exec('CREATE TABLE notes (x TEXT)');
        db.close();
      },
    ]) {
      const dir = path.join(tempDir(), 'stores', 'x');
      mkdirSync(dir, { recursive: true });
      const file = path.join(dir, 'store.db');
      make(file);
      const before = fileState(file);
      expect(await start(file)).toMatchObject({
        kind: 'recovery',
        problem: { reason: 'unreadable' },
      });
      expect(fileState(file)).toBe(before);
      expect(existsSync(path.join(dir, 'snapshots'))).toBe(false);
    }
  });
});

describe('review 10: a failed start says what failed', () => {
  it('carries the error name and code (not shown to the owner, logged)', async () => {
    const { file } = v1Store();
    expect(await start(file, { migrations: [...MIGRATIONS, broken] })).toMatchObject({
      kind: 'upgradeFailed',
      error: {
        name: 'MigrationError',
        code: 'MIGRATION_FAILED',
        cause: { name: 'SqliteError', code: 'SQLITE_ERROR' },
      },
    });
  });

  it('a plain tag keeps its name', async () => {
    const dir = path.join(tempDir(), 'stores', 'x');
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'store.db');
    writeFileSync(file, '');
    expect(await start(file)).toMatchObject({ error: { name: 'NotAStore' } });
    const other = v1Store();
    expect(await start(other.file, { expectedStoreId: newUuidV7() })).toMatchObject({
      error: { name: 'StoreMetaMismatch' },
    });
  });
});

describe('review follow-up: a lock met by the migration itself is busy, not a failed upgrade', () => {
  it('reports busy in recovery, data unchanged, and the next start upgrades', async () => {
    const { file } = v1Store();
    const other = openStore(file);
    other.exec('BEGIN IMMEDIATE; CREATE TABLE zz_lock (x);');
    try {
      expect(await start(file)).toMatchObject({
        kind: 'recovery',
        schemaVersion: 1,
        problem: { reason: 'busy' },
        error: { code: 'MIGRATION_FAILED', cause: { code: 'SQLITE_BUSY' } },
      });
    } finally {
      other.exec('ROLLBACK');
      other.close();
    }
    expect((await start(file)).kind).toBe('ready');
  }, 30_000);
});

describe('review 11: a failed migration keeps the data of a WAL left by the last run', () => {
  it('the committed rows in the WAL are still there afterwards', async () => {
    const { file } = v1Store();
    const writer = openStore(file);
    writer.pragma('wal_autocheckpoint = 0');
    writer.prepare("UPDATE store_meta SET business_name = 'Only in the WAL'").run();
    const copy = path.join(tempDir(), 'store.db');
    copyFileSync(file, copy);
    copyFileSync(`${file}-wal`, `${copy}-wal`);
    writer.close();
    expect(await start(copy, { migrations: [...MIGRATIONS, broken] })).toMatchObject({
      kind: 'upgradeFailed',
    });
    const ro = openStore(copy, { readonly: true });
    expect(ro.prepare('SELECT business_name AS n FROM store_meta').get()).toEqual({
      n: 'Only in the WAL',
    });
    expect(ro.pragma('user_version', { simple: true })).toBe(1);
    ro.close();
  });
});

describe('review 16: ledger problems get the right reason', () => {
  it('a database with a version but no migration ledger is unreadable', async () => {
    const dir = path.join(tempDir(), 'stores', 'x');
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'store.db');
    const db = openStore(file);
    db.exec('CREATE TABLE other (x)');
    db.pragma('user_version = 1');
    db.close();
    expect(await start(file)).toMatchObject({
      kind: 'recovery',
      problem: { reason: 'unreadable' },
    });
  });

  it('a broken migration list in the app is an app failure, not the store’s', async () => {
    const { file } = v1Store();
    await expect(
      startStore(file, options({ migrations: [{ ...broken, version: 7 }] })),
    ).rejects.toMatchObject({ code: 'BAD_MIGRATION_LIST' });
  });
});

describe('through the service host', () => {
  it('review 3 and 14: answers app.status as `starting` at once, and queues the rest in order', async () => {
    const { root } = v1Store();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { send } = await boot(root, { beforeOpen: () => gate, waitForOpen: false });
    expect(await send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: { mode: 'starting' },
    });
    const order: string[] = [];
    const a = send({ type: 'auth.listUsers', v: 1, payload: {} }).then((r) => {
      order.push('a');
      return r;
    });
    const b = send({ type: 'auth.listUsers', v: 1, payload: {} }).then((r) => {
      order.push('b');
      return r;
    });
    const early = await Promise.race([
      a.then(() => 'answered'),
      new Promise((r) => setTimeout(() => r('waiting'), 150)),
    ]);
    expect(early).toBe('waiting');
    // app.status still answers while the others wait.
    expect(await send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: { mode: 'starting' },
    });
    release();
    expect(await a).toMatchObject({ status: 'ok' });
    expect(await b).toMatchObject({ status: 'ok' });
    expect(order).toEqual(['a', 'b']);
    expect(await send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: { mode: 'ready', schemaVersion: MIGRATIONS.length },
    });
  });

  it('review 15: stop() while the store is opening leaves nothing open', async () => {
    const { root, file } = v1Store();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { host } = await boot(root, { beforeOpen: () => gate, waitForOpen: false });
    const stopped = host.stop();
    release();
    await stopped;
    // Windows cannot delete a file that is open: the store must be closed.
    rmSync(file);
    rmSync(`${file}-wal`, { force: true });
    rmSync(`${file}-shm`, { force: true });
    expect(existsSync(file)).toBe(false);
  });

  it('review follow-up: stop() while the instance lock is being taken leaves it free', async () => {
    const dataDir = tempDir();
    const startOne = () => {
      let deliver: ((message: unknown, ports: never[]) => void) | null = null;
      const posted: FromHost[] = [];
      const host = startServiceHost({
        post: (m) => posted.push(m),
        onMessage: (fn) => (deliver = fn),
      });
      deliver!(
        { kind: 'init', config: { dataDir, appVersion: '0.1.0', buildId: '0.1.0+dev.abc1234' } },
        [],
      );
      return { host, posted };
    };
    const first = startOne();
    await first.host.stop(); // before the lock is taken
    await new Promise((r) => setTimeout(r, 300));
    expect(first.posted).toEqual([]);
    const second = startOne();
    onCleanup(() => void second.host.stop());
    await expect.poll(() => second.posted[0]?.kind).toBe('ready');
  });

  it('review 17: a problem mode answers only app.status', async () => {
    const { root, file } = v1Store();
    writeFileSync(file, 'not a database '.repeat(500));
    const { send } = await boot(root);
    for (const request of [
      { type: 'op.status', v: 1, payload: { opId: newUuidV7() } },
      { type: 'session.touch', v: 1, payload: {} },
    ]) {
      expect(await send(request)).toMatchObject({ error: { code: 'NOT_ALLOWED_IN_MODE' } });
    }
  });

  it('review 10: the machine audit and log name the error', async () => {
    const { root, file } = v1Store();
    const db = openStore(file);
    db.exec('ALTER TABLE operation_result ADD COLUMN actor_user_id TEXT');
    db.close();
    await boot(root);
    const lines = readFileSync(path.join(root, 'machine-audit.log'), 'utf8').trim().split('\n');
    expect(JSON.parse(lines.at(-1) ?? '{}')).toMatchObject({
      event: 'schema.upgrade_failed',
      detail: { errorName: 'MigrationError', errorCode: 'MIGRATION_FAILED' },
    });
  });
});
