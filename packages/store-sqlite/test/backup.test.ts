// T060 / US7: the store-level manual backup. One self-contained file, verified (integrity, foreign
// keys, schema version, rows per table) before it gets its final name (AC-701); a missing, full or
// unusable destination leaves no file under the final name and the live store unaffected (AC-702,
// research R-10).
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { backupStore, BackupError, migrate, openStore, tableCounts } from '../src/index.ts';
import { onCleanup, tempDir } from './helpers.ts';

function liveStore() {
  const file = path.join(tempDir(), 'store.db');
  const db = openStore(file);
  onCleanup(() => db.close());
  migrate(db, { appVersion: '0.1.0+test', nowUtc: () => '2026-12-10T01:00:00.000Z' });
  db.exec(`CREATE TABLE IF NOT EXISTS t_backup_probe (id INTEGER PRIMARY KEY, v TEXT)`);
  const insert = db.prepare('INSERT INTO t_backup_probe (v) VALUES (?)');
  // One transaction: each commit is flushed to disk (synchronous = FULL), 500 of them take seconds.
  db.transaction(() => {
    for (let i = 0; i < 500; i++) insert.run(`row ${i}`);
  })();
  return { db, file, insert };
}

describe('backupStore (AC-701)', () => {
  it('writes one verified file with the same rows per table and schema version', () => {
    const { db } = liveStore();
    const dir = tempDir();
    const dest = path.join(dir, 'backup.db');
    const result = backupStore(db, dest, { freeBytes: 10 * 1024 ** 3 });
    expect(result.path).toBe(dest);
    expect(result.sizeBytes).toBeGreaterThan(0);
    expect(readdirSync(dir)).toEqual(['backup.db']); // no -wal, -shm or partial beside it
    const copy = openStore(dest, { readonly: true });
    onCleanup(() => copy.close());
    expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(copy.pragma('user_version', { simple: true })).toBe(
      db.pragma('user_version', { simple: true }),
    );
    expect(tableCounts(copy)).toEqual(tableCounts(db));
    expect(result.counts).toEqual(tableCounts(db));
  });

  it('is the store at one moment: writes after the backup are not in it, and the store keeps working', () => {
    const { db, insert } = liveStore();
    const dest = path.join(tempDir(), 'backup.db');
    const before = tableCounts(db)['t_backup_probe'];
    backupStore(db, dest, { freeBytes: 10 * 1024 ** 3 });
    insert.run('after the backup');
    const copy = openStore(dest, { readonly: true });
    onCleanup(() => copy.close());
    expect(tableCounts(copy)['t_backup_probe']).toBe(before);
    expect(tableCounts(db)['t_backup_probe']).toBe((before ?? 0) + 1);
  });
  it('a write in progress on another connection is not in the copy, and still commits afterwards', () => {
    const { db, file } = liveStore();
    const before = tableCounts(db)['t_backup_probe'] ?? 0;
    // Another connection (as a second till or tool would) holds an open write transaction.
    const other = openStore(file);
    onCleanup(() => other.close());
    other.exec('BEGIN IMMEDIATE');
    other.prepare('INSERT INTO t_backup_probe (v) VALUES (?)').run('not yet committed');
    const dest = path.join(tempDir(), 'backup.db');
    const result = backupStore(db, dest, { freeBytes: 10 * 1024 ** 3 });
    other.exec('COMMIT');
    expect(result.counts['t_backup_probe']).toBe(before);
    const copy = openStore(dest, { readonly: true });
    onCleanup(() => copy.close());
    expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(tableCounts(copy)['t_backup_probe']).toBe(before);
    expect(tableCounts(db)['t_backup_probe']).toBe(before + 1);
  });
});

describe('a failed backup leaves nothing under the final name (AC-702)', () => {
  it('missing folder → unwritable', () => {
    const { db } = liveStore();
    const dest = path.join(tempDir(), 'gone', 'backup.db');
    expect(() => backupStore(db, dest, { freeBytes: 10 * 1024 ** 3 })).toThrow(
      expect.objectContaining({ name: 'BackupError', kind: 'unwritable' }),
    );
    expect(existsSync(dest)).toBe(false);
  });

  it('a file where the folder should be → unwritable', () => {
    const { db } = liveStore();
    const notDir = path.join(tempDir(), 'file');
    writeFileSync(notDir, 'x');
    expect(() => backupStore(db, path.join(notDir, 'backup.db'), { freeBytes: 1e12 })).toThrow(
      expect.objectContaining({ kind: 'unwritable' }),
    );
  });

  it('not enough free space → full, before anything is written', () => {
    const { db } = liveStore();
    const dir = tempDir();
    expect(() => backupStore(db, path.join(dir, 'backup.db'), { freeBytes: 1024 })).toThrow(
      expect.objectContaining({ kind: 'full' }),
    );
    expect(readdirSync(dir)).toEqual([]);
  });

  it('an existing file is never replaced', () => {
    const { db } = liveStore();
    const dir = tempDir();
    const dest = path.join(dir, 'backup.db');
    writeFileSync(dest, 'the owner’s file');
    expect(() => backupStore(db, dest, { freeBytes: 1e12 })).toThrow(
      expect.objectContaining({ kind: 'exists' }),
    );
    expect(readdirSync(dir)).toEqual(['backup.db']);
  });

  it('a leftover partial file from an interrupted backup is replaced, not kept', () => {
    const { db } = liveStore();
    const dir = tempDir();
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, '.backup.db.partial'), 'half a copy');
    backupStore(db, path.join(dir, 'backup.db'), { freeBytes: 1e12 });
    expect(readdirSync(dir)).toEqual(['backup.db']);
  });

  it('BackupError is exported for the service', () => {
    expect(new BackupError('full', 'x').kind).toBe('full');
  });
});
