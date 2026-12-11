// T018: checksum ledger, downgrade refusal, single-transaction apply (research R-3).
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS, MigrationError, migrate, openStore, type Migration } from '../src/index.ts';
import { tempDir } from './helpers.ts';

function mig(version: number, name: string, sql: string): Migration {
  return { version, name, sql, checksum: `${version}-${sql.length}` };
}

describe('migrate', () => {
  it('applies every migration once and records each', () => {
    const db = openStore(path.join(tempDir(), 'store.db'));
    const first = migrate(db, { appVersion: '0.1.0+1.abcdef0' });
    expect(first).toMatchObject({ fromVersion: 0, toVersion: MIGRATIONS.length });
    const again = migrate(db, { appVersion: '0.1.0+1.abcdef0' });
    expect(again.applied).toEqual([]);
    expect(db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
    const ledger = db
      .prepare('select version, name, checksum, app_version from schema_migration')
      .all();
    expect(ledger).toEqual(
      MIGRATIONS.map((m) => ({
        version: m.version,
        name: m.name,
        checksum: m.checksum,
        app_version: '0.1.0+1.abcdef0',
      })),
    );
    expect(MIGRATIONS.map((m) => m.name)).toEqual([
      '0001_foundation.sql',
      '0002_operation_actor.sql',
      '0003_audit_head.sql',
      '0004_first_sale.sql',
    ]);
    db.close();
  });

  it('0002 adds the sender of each stored command; rows stored before it keep no sender', () => {
    const db = openStore(path.join(tempDir(), 'store.db'));
    migrate(db, { appVersion: 't', migrations: MIGRATIONS.slice(0, 1) });
    db.prepare(
      "insert into operation_result (op_id, type, request_hash, status, result_json, committed_at_utc) values ('old', 'user.create', ?, 'ok', '{}', '2026-12-10T00:00:00.000Z')",
    ).run('a'.repeat(64));
    expect(migrate(db, { appVersion: 't', migrations: MIGRATIONS.slice(0, 2) })).toMatchObject({
      fromVersion: 1,
      toVersion: 2,
    });
    expect(db.prepare('select op_id, actor_user_id from operation_result').all()).toEqual([
      { op_id: 'old', actor_user_id: null },
    ]);
    db.close();
  });

  it('refuses a database written by a newer schema (FR-042)', () => {
    const db = openStore(path.join(tempDir(), 'store.db'));
    migrate(db, { appVersion: 't' });
    db.pragma(`user_version = ${MIGRATIONS.length + 1}`);
    expect(() => migrate(db, { appVersion: 't' })).toThrow(MigrationError);
    try {
      migrate(db, { appVersion: 't' });
    } catch (e) {
      expect((e as MigrationError).code).toBe('DOWNGRADE_REFUSED');
    }
    db.close();
  });

  it('detects an edited migration file (checksum mismatch)', () => {
    const db = openStore(path.join(tempDir(), 'store.db'));
    migrate(db, { appVersion: 't' });
    const edited = MIGRATIONS.map((m) => ({ ...m, checksum: 'tampered' }));
    expect(() => migrate(db, { appVersion: 't', migrations: edited })).toThrow(/checksum/i);
    db.close();
  });

  it('applies all pending migrations in one transaction: a failure leaves the old version intact (AC-602)', () => {
    const db = openStore(path.join(tempDir(), 'store.db'));
    migrate(db, { appVersion: 't' });
    const base = MIGRATIONS.length;
    const extra = [
      ...MIGRATIONS,
      mig(base + 1, '0002_ok.sql', 'create table extra_ok(id integer primary key);'),
      mig(
        base + 2,
        '0003_broken.sql',
        'create table extra_bad(id integer primary key); select * from no_such_table;',
      ),
    ];
    let caught: unknown;
    try {
      migrate(db, { appVersion: 't', migrations: extra });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(MigrationError);
    expect((caught as MigrationError).code).toBe('MIGRATION_FAILED');
    expect(db.pragma('user_version', { simple: true })).toBe(base);
    const tables = db.prepare("select name from sqlite_master where name like 'extra_%'").all();
    expect(tables).toEqual([]);
    expect(db.prepare('select count(*) as n from schema_migration').get()).toEqual({ n: base });
    db.close();
  });

  it('calls the snapshot hook before applying (T049 plugs in here)', () => {
    const db = openStore(path.join(tempDir(), 'store.db'));
    const calls: Array<[number, number]> = [];
    migrate(db, { appVersion: 't', beforeApply: (from, to) => calls.push([from, to]) });
    migrate(db, { appVersion: 't', beforeApply: (from, to) => calls.push([from, to]) });
    expect(calls).toEqual([[0, MIGRATIONS.length]]);
    db.close();
  });

  it('reports a missing migration ledger as a MigrationError, not a raw SQLite error', () => {
    const db = openStore(path.join(tempDir(), 'store.db'));
    migrate(db, { appVersion: 't' });
    db.exec('DROP TABLE schema_migration');
    let caught: unknown;
    try {
      migrate(db, { appVersion: 't' });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(MigrationError);
    expect((caught as MigrationError).code).toBe('LEDGER_MISSING');
    db.close();
  });
});
