// T044: migration interrupted at each step (SC-003, AC-601, AC-602; research R-3). `npm run fault`.
// A version-1 store built from the synthetic fixture is upgraded by a child process that is killed
// 20 times at each upgrade step (`migrated` is inside the transaction, before COMMIT), then 20 more
// times at random moments between the start of the checks and the end of the upgrade. After every
// kill the store must be either:
//   - still version 1 with every row as it was; or
//   - fully upgraded, with exactly one `schema.upgraded` entry and its snapshot recorded;
// and the next start must finish the upgrade (or open the upgraded store) with nothing lost, no
// partial snapshot left and at most the kept number of snapshots.
// A process kill is not a power cut: the OS still flushes its cache. The power-off run is ENV-A.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MIGRATIONS, openStore, verifyChain, type Db } from '@tindahanpos/store-sqlite';
import { KEEP_SNAPSHOTS, type UpgradeStep } from '@tindahanpos/service';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadFixtureStore } from '../fixtures/load.ts';

const CYCLES = 20;
const STEPS: UpgradeStep[] = ['checked', 'snapshot', 'migrated', 'committed', 'pruned'];
const LATEST = MIGRATIONS.length;
const repo = path.resolve(import.meta.dirname, '../..');
const work = mkdtempSync(path.join(tmpdir(), 'tindahanpos-fault-migrate-'));
const childFile = path.join(
  repo,
  'node_modules',
  '.cache',
  'tindahanpos-fault-migrate',
  'migrate-child.mjs',
);
const fixture = path.join(work, 'fixture-v1.db');
let original: Record<string, string> = {};

/** A checksum per table over the columns that table had at version 1 (schema_migration aside). */
function contents(db: Db, tables: Map<string, string[]>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [table, cols] of tables) {
    const rows = db
      .prepare(`SELECT ${cols.join(', ')} FROM "${table}" ORDER BY rowid`)
      .raw()
      .all();
    out[table] = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  }
  return out;
}

let v1Columns = new Map<string, string[]>();
/** audit_entry and backup_record gain rows in the upgrade; their version-1 rows must not change. */
let v1Audit = { lastSeq: 0, columns: [] as string[], checksum: '' };
let v1Backups = { lastRowid: 0, columns: [] as string[], checksum: '' };

const columnsOf = (db: Db, table: string) =>
  (db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>).map((c) => c.name);

function rowsChecksum(db: Db, table: string, columns: string[], key: string, upTo: number): string {
  const rows = db
    .prepare(`SELECT ${columns.join(', ')} FROM "${table}" WHERE ${key} <= ? ORDER BY ${key}`)
    .raw()
    .all(upTo);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

beforeAll(async () => {
  loadFixtureStore(fixture, {
    seed: 44,
    auditEntries: 5000,
    endUtc: '2026-12-01T00:00:00.000Z',
    migrations: MIGRATIONS.slice(0, 1),
  });
  const db = openStore(fixture, { readonly: true });
  const tables = db
    .prepare(
      // audit_entry and backup_record gain rows during the upgrade: their v1 rows are compared below.
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('schema_migration', 'audit_entry', 'backup_record')",
    )
    .all() as Array<{ name: string }>;
  v1Columns = new Map(
    tables.map((t) => [
      t.name,
      (db.prepare(`PRAGMA table_info("${t.name}")`).all() as Array<{ name: string }>).map(
        (c) => c.name,
      ),
    ]),
  );
  original = contents(db, v1Columns);
  const auditColumns = columnsOf(db, 'audit_entry');
  const lastSeq = count(db, 'SELECT coalesce(max(seq), 0) AS n FROM audit_entry');
  v1Audit = {
    lastSeq,
    columns: auditColumns,
    checksum: rowsChecksum(db, 'audit_entry', auditColumns, 'seq', lastSeq),
  };
  const backupColumns = columnsOf(db, 'backup_record');
  const lastRowid = count(db, 'SELECT coalesce(max(rowid), 0) AS n FROM backup_record');
  v1Backups = {
    lastRowid,
    columns: backupColumns,
    checksum: rowsChecksum(db, 'backup_record', backupColumns, 'rowid', lastRowid),
  };
  db.close();
  expect(lastSeq).toBeGreaterThanOrEqual(5000);
  // Bundle the child with Vite so the workspace sources (TypeScript, `?raw` SQL) run in plain Node.
  await build({
    configFile: false,
    logLevel: 'silent',
    ssr: { noExternal: true, external: ['better-sqlite3'] },
    build: {
      ssr: path.join(import.meta.dirname, 'migrate-child.ts'),
      outDir: path.dirname(childFile),
      emptyOutDir: true,
      minify: false,
      target: 'node24',
      rollupOptions: { output: { entryFileNames: 'migrate-child.mjs', format: 'es' } },
    },
  });
}, 120_000);

afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 3 }));

interface Run {
  stdout: string;
  steps: Array<{ step: string; at: number }>;
}

let runs = 0;

function runChild(file: string, killAt: UpgradeStep | 'none', killAfterMs?: number): Promise<Run> {
  return new Promise((resolve, reject) => {
    const spawnedAt = Date.now();
    const markers = path.join(work, `markers-${++runs}.txt`);
    const child = spawn(process.execPath, [childFile, file, killAt, markers], {
      cwd: repo,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timer: ReturnType<typeof setTimeout> | null = null;
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString();
      if (killAfterMs !== undefined && !timer && stdout.includes('started')) {
        timer = setTimeout(() => child.kill('SIGKILL'), killAfterMs);
      }
    });
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (code !== 0 && code !== null && stderr && !/SIGKILL|^$/.test(stderr)) {
        reject(new Error(`child failed (${code}): ${stderr}`));
        return;
      }
      const steps = existsSync(markers)
        ? readFileSync(markers, 'utf8')
            .trim()
            .split('\n')
            .map((line) => {
              const [step = '', at = '0'] = line.split(' ');
              return { step, at: Number(at) - spawnedAt };
            })
        : [];
      resolve({ stdout, steps });
    });
  });
}

/** A fresh copy of the version-1 fixture in its own store folder. */
function freshStore(label: string): string {
  const dir = mkdtempSync(path.join(work, `${label}-`));
  mkdirSync(path.join(dir, 'store'));
  const file = path.join(dir, 'store', 'store.db');
  copyFileSync(fixture, file);
  return file;
}

const count = (db: Db, sql: string) => (db.prepare(sql).get() as { n: number }).n;

/** The store after a kill: all of version 1, or all of the upgrade. Returns the version found. */
function assertWholeVersion(file: string): number {
  const db = openStore(file, { readonly: true });
  try {
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(verifyChain(db).ok).toBe(true);
    expect(contents(db, v1Columns)).toEqual(original);
    // Every version-1 audit and backup row is still there, unchanged (review 13).
    expect(rowsChecksum(db, 'audit_entry', v1Audit.columns, 'seq', v1Audit.lastSeq)).toBe(
      v1Audit.checksum,
    );
    expect(rowsChecksum(db, 'backup_record', v1Backups.columns, 'rowid', v1Backups.lastRowid)).toBe(
      v1Backups.checksum,
    );
    const version = db.pragma('user_version', { simple: true }) as number;
    expect(count(db, 'SELECT max(seq) AS n FROM audit_entry')).toBe(
      v1Audit.lastSeq + (version === 1 ? 0 : 1),
    );
    const upgraded = count(
      db,
      "SELECT count(*) AS n FROM audit_entry WHERE event = 'schema.upgraded'",
    );
    const recorded = count(
      db,
      "SELECT count(*) AS n FROM backup_record WHERE kind = 'pre_migration'",
    );
    if (version === 1) {
      expect([upgraded, recorded]).toEqual([0, 0]);
      expect(count(db, 'SELECT count(*) AS n FROM schema_migration')).toBe(1);
    } else {
      expect(version).toBe(LATEST);
      expect([upgraded, recorded]).toEqual([1, 1]);
      const snap = db
        .prepare('SELECT snapshot_path AS p FROM schema_migration WHERE version = ?')
        .get(LATEST) as { p: string };
      expect(existsSync(snap.p)).toBe(true);
    }
    return version;
  } finally {
    db.close();
  }
}

/** The next start completes the job, and the snapshot folder holds only complete snapshots. */
async function assertRestartCompletes(file: string): Promise<void> {
  const run = await runChild(file, 'none');
  expect(run.stdout).toContain('completed');
  expect(assertWholeVersion(file)).toBe(LATEST);
  const snaps = path.join(path.dirname(file), 'snapshots');
  const names = existsSync(snaps) ? readdirSync(snaps) : [];
  expect(names.filter((n) => n.includes('.partial'))).toEqual([]);
  expect(names.length).toBeGreaterThan(0);
  expect(names.length).toBeLessThanOrEqual(KEEP_SNAPSHOTS);
  for (const n of names) {
    const snap = openStore(path.join(snaps, n), { readonly: true });
    expect(snap.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(snap.pragma('user_version', { simple: true })).toBe(1);
    snap.close();
  }
}

const tally = { v1: 0, upgraded: 0 };

describe('migration interrupted at each step (SC-003, AC-601, AC-602)', () => {
  it('the uninterrupted run upgrades and is the baseline', async () => {
    const file = freshStore('base');
    expect((await runChild(file, 'none')).stdout).toContain('completed');
    expect(assertWholeVersion(file)).toBe(LATEST);
  }, 60_000);

  for (const step of STEPS) {
    it(`killed after "${step}" ${CYCLES}× loses nothing and the next start finishes`, async () => {
      for (let i = 0; i < CYCLES; i++) {
        const file = freshStore(step);
        const run = await runChild(file, step);
        expect(run.stdout).not.toContain('completed');
        const version = assertWholeVersion(file);
        // Before COMMIT the store is version 1; from `committed` on it is upgraded.
        expect(version).toBe(['committed', 'pruned'].includes(step) ? LATEST : 1);
        tally[version === 1 ? 'v1' : 'upgraded']++;
        await assertRestartCompletes(file);
      }
    }, 300_000);
  }

  it(`killed at a random moment ${CYCLES}× loses nothing`, async () => {
    const calibration = await runChild(freshStore('cal'), 'none');
    const at = (step: string) =>
      (calibration.steps.find((s) => s.step === step)?.at ?? 0) -
      (calibration.steps.find((s) => s.step === 'start')?.at ?? 0);
    // From just before the checks to well past the end: the steps after the snapshot take a few ms,
    // and one calibration run varies by ±40 %, so a window that ends at `pruned` can miss the late
    // steps altogether. Kills that land after the end count as `completed`.
    const from = Math.max(0, at('checked') - 20);
    const to = Math.round(at('pruned') * 1.5) + 50;
    const landed: Record<string, number> = {};
    for (let i = 0; i < CYCLES; i++) {
      const file = freshStore('random');
      const run = await runChild(file, 'none', from + Math.random() * (to - from));
      const last = run.steps.at(-1)?.step ?? 'none';
      const where = run.stdout.includes('completed') ? 'completed' : `after ${last}`;
      landed[where] = (landed[where] ?? 0) + 1;
      tally[assertWholeVersion(file) === 1 ? 'v1' : 'upgraded']++;
      await assertRestartCompletes(file);
    }
    console.info(
      `random kills landed: ${JSON.stringify(landed)}; outcomes: ${JSON.stringify(tally)}; window ${Math.round(from)}–${Math.round(to)} ms`,
    );
    // The point of random kills: they land on both sides of the commit, not at one spot. The steps
    // after the snapshot last a few ms, so which named step a kill follows is luck; the deterministic
    // kills above cover each step.
    const beforeCommit = ['after start', 'after checked', 'after snapshot', 'after migrated'];
    expect(Object.keys(landed).length).toBeGreaterThanOrEqual(2);
    expect(beforeCommit.some((k) => (landed[k] ?? 0) > 0)).toBe(true);
    expect(['after committed', 'after pruned', 'completed'].some((k) => (landed[k] ?? 0) > 0)).toBe(
      true,
    );
  }, 300_000);
});
