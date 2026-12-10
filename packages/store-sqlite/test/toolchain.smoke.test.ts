// Toolchain smoke (T008): the pinned better-sqlite3 prebuild loads under the test runner's Node and
// supports the pragmas research R-2 requires. Schema and pragma behavior tests arrive in T012.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('better-sqlite3 toolchain', () => {
  it('opens a real file with WAL and synchronous=FULL', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tindahanpos smoke '));
    dirs.push(dir);
    const db = new Database(path.join(dir, 'smoke.db'));
    try {
      db.pragma('journal_mode = WAL');
      db.pragma('synchronous = FULL');
      expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
      expect(db.pragma('synchronous', { simple: true })).toBe(2);
      const version = db.prepare('select sqlite_version() as v').get() as { v: string };
      expect(version.v).toMatch(/^3\.\d+\.\d+$/);
    } finally {
      db.close();
    }
  });
});
