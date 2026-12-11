// T043: upgrades on representative synthetic data (SC-005, AC-601, AC-602, AC-603; research R-3).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadFixtureStore } from '../../../tools/fixtures/load.ts';
import {
  checkLedger,
  migrate,
  MigrationError,
  MIGRATIONS,
  openStore,
  snapshotStore,
  tableCounts,
  verifyChain,
  type Db,
  type Migration,
} from '../src/index.ts';
import { tempDir } from './helpers.ts';

const DATASET = { seed: 20261210, auditEntries: 3000, endUtc: '2026-12-01T00:00:00.000Z' };
const V1 = MIGRATIONS.slice(0, 1);

const fileHash = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

function fixtureV1(): string {
  const file = path.join(tempDir(), 'store.db');
  loadFixtureStore(file, { ...DATASET, migrations: V1 });
  return file;
}

/** A checksum of every row of every table, over the columns the table had at version 1. */
function contentChecksums(db: Db, columns: Map<string, string[]>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [table, cols] of columns) {
    const rows = db
      .prepare(`SELECT ${cols.join(', ')} FROM "${table}" ORDER BY rowid`)
      .raw()
      .all();
    out[table] = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  }
  return out;
}

function columnsOf(db: Db): Map<string, string[]> {
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'schema_migration'",
    )
    .all() as Array<{ name: string }>;
  return new Map(
    tables.map((t) => [
      t.name,
      (db.prepare(`PRAGMA table_info("${t.name}")`).all() as Array<{ name: string }>).map(
        (c) => c.name,
      ),
    ]),
  );
}

const broken: Migration = {
  version: MIGRATIONS.length + 1,
  name: '9999_broken.sql',
  sql: 'CREATE TABLE half_done (id INTEGER PRIMARY KEY); SELECT * FROM no_such_table;',
  checksum: 'b'.repeat(64),
};

describe('upgrade on the synthetic fixture (T043)', () => {
  it('version 1 → latest keeps every row of every table and the audit chain (SC-005)', () => {
    const file = fixtureV1();
    const db = openStore(file);
    const columns = columnsOf(db);
    const before = { counts: tableCounts(db), sums: contentChecksums(db, columns) };
    expect(before.counts['audit_entry']).toBe(DATASET.auditEntries);
    expect(before.counts['app_user']).toBeGreaterThan(3);

    const result = migrate(db, { appVersion: '0.2.0' });
    expect(result).toMatchObject({ fromVersion: 1, toVersion: MIGRATIONS.length });
    const after = tableCounts(db);
    for (const [table, n] of Object.entries(before.counts)) {
      // The migration ledger gains one row per migration; every other table keeps its rows.
      expect(after[table]).toBe(table === 'schema_migration' ? MIGRATIONS.length : n);
    }
    expect(contentChecksums(db, columns)).toEqual(before.sums);
    expect(verifyChain(db)).toMatchObject({ ok: true, lastSeq: DATASET.auditEntries });
    db.close();
  });

  it('a migration that fails leaves the file byte-identical (AC-602)', () => {
    const file = fixtureV1();
    const hash = fileHash(file);
    const db = openStore(file);
    let caught: unknown;
    try {
      migrate(db, { appVersion: '0.2.0', migrations: [...MIGRATIONS, broken] });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(MigrationError);
    expect((caught as MigrationError).code).toBe('MIGRATION_FAILED');
    expect(db.pragma('user_version', { simple: true })).toBe(1);
    db.close();
    expect(fileHash(file)).toBe(hash);
  });

  it('a store newer than this app is refused from a read-only connection, unchanged (AC-603)', () => {
    const file = fixtureV1();
    const rw = openStore(file);
    rw.pragma('user_version = 99');
    rw.close();
    const hash = fileHash(file);
    const ro = openStore(file, { readonly: true });
    expect(() => checkLedger(ro)).toThrow(
      expect.objectContaining({ code: 'DOWNGRADE_REFUSED' }) as Error,
    );
    ro.close();
    expect(fileHash(file)).toBe(hash);
  });

  it('a changed checksum of an applied migration is found before anything runs', () => {
    const file = fixtureV1();
    const rw = openStore(file);
    rw.prepare("UPDATE schema_migration SET checksum = 'x' WHERE version = 1").run();
    rw.close();
    const ro = openStore(file, { readonly: true });
    expect(() => checkLedger(ro)).toThrow(
      expect.objectContaining({ code: 'CHECKSUM_MISMATCH' }) as Error,
    );
    ro.close();
  });

  it('checkLedger reports the pending range without changing anything', () => {
    const file = fixtureV1();
    const ro = openStore(file, { readonly: true });
    expect(checkLedger(ro)).toEqual({ current: 1, latest: MIGRATIONS.length });
    ro.close();
  });

  it('records the snapshot and runs the caller’s writes in the same transaction', () => {
    const file = fixtureV1();
    const db = openStore(file);
    migrate(db, {
      appVersion: '0.2.0',
      snapshotPath: 'C:\\snap\\pre-migration-1-2.db',
      inTransaction: (d, range) => {
        expect(d.inTransaction).toBe(true);
        expect(range).toEqual({ fromVersion: 1, toVersion: MIGRATIONS.length });
      },
    });
    expect(
      db.prepare('SELECT version, snapshot_path FROM schema_migration ORDER BY version').all(),
    ).toEqual([
      { version: 1, snapshot_path: null },
      ...MIGRATIONS.slice(1).map((m) => ({
        version: m.version,
        snapshot_path: 'C:\\snap\\pre-migration-1-2.db',
      })),
    ]);
    db.close();

    // A throw from the caller's writes rolls the whole upgrade back.
    const other = fixtureV1();
    const hash = fileHash(other);
    const db2 = openStore(other);
    expect(() =>
      migrate(db2, {
        appVersion: '0.2.0',
        inTransaction: () => {
          throw new Error('record failed');
        },
      }),
    ).toThrow(expect.objectContaining({ code: 'MIGRATION_FAILED' }) as Error);
    db2.close();
    expect(fileHash(other)).toBe(hash);
  });
});

describe('pre-migration snapshot (T049; research R-10)', () => {
  it('is a verified copy with the same row counts, and no partial file is left', async () => {
    const file = fixtureV1();
    const dir = path.join(tempDir(), 'snapshots');
    mkdirSync(dir);
    const ro = openStore(file, { readonly: true });
    const dest = path.join(dir, 'pre-migration-1-2-20261210T010000Z.db');
    const snap = await snapshotStore(ro, dest);
    expect(snap.path).toBe(dest);
    expect(snap.counts).toEqual(tableCounts(ro));
    expect(snap.sizeBytes).toBeGreaterThan(0);
    ro.close();
    expect(readdirSync(dir)).toEqual(['pre-migration-1-2-20261210T010000Z.db']);
    const copy = openStore(dest, { readonly: true });
    expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(tableCounts(copy)).toEqual(snap.counts);
    expect(copy.pragma('user_version', { simple: true })).toBe(1);
    copy.close();
  });

  it('fails without leaving anything under the final name', async () => {
    const file = fixtureV1();
    const ro = openStore(file, { readonly: true });
    const dest = path.join(tempDir(), 'missing-folder', 'snap.db');
    await expect(snapshotStore(ro, dest)).rejects.toThrow();
    ro.close();
    expect(existsSync(dest)).toBe(false);
  });
});
