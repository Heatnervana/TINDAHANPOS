// T027: interrupted first-run setup (AC-103, SC-003; research R-4). `npm run fault`.
// A child process runs setup and is killed 20 times at each R-4 step, then 20 more times at random
// moments (which also lands inside the SQLite transaction). After every kill the startup rules run
// (delete .pending-*, read machine.json) and the result must be one of:
//   - no active store, and setup can start again from the beginning; or
//   - an active store that is complete (store, register, owner, recovery code, audit, op result).
// Any store folder under a final name must be complete, whether or not machine.json names it.
// A process kill is not a power cut: the OS still flushes its cache. T027b repeats this as a VM
// power-off on ENV-A.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openStore, verifyChain } from '@tindahanpos/store-sqlite';
import { cleanPending, readMachineConfig, type BuildStep } from '@tindahanpos/service';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const CYCLES = 20;
const STEPS: BuildStep[] = ['pending', 'migrated', 'committed', 'closed', 'renamed', 'configured'];
const repo = path.resolve(import.meta.dirname, '../..');
const work = mkdtempSync(path.join(tmpdir(), 'tindahanpos-fault-'));
const childFile = path.join(repo, 'node_modules', '.cache', 'tindahanpos-fault', 'setup-child.mjs');

beforeAll(async () => {
  // Bundle the child with Vite so the workspace sources (TypeScript, `?raw` SQL) run in plain Node.
  await build({
    configFile: false,
    logLevel: 'silent',
    ssr: { noExternal: true, external: ['better-sqlite3'] },
    build: {
      ssr: path.join(import.meta.dirname, 'setup-child.ts'),
      outDir: path.dirname(childFile),
      emptyOutDir: true,
      minify: false,
      rollupOptions: { output: { entryFileNames: 'setup-child.mjs', format: 'es' } },
    },
  });
}, 60_000);

afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 3 }));

interface Run {
  code: number | null;
  stdout: string;
  ms: number;
}

function runChild(root: string, killAt: BuildStep | 'none', killAfterMs?: number): Promise<Run> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(process.execPath, [childFile, root, killAt], {
      cwd: repo,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    const timer =
      killAfterMs === undefined ? null : setTimeout(() => child.kill('SIGKILL'), killAfterMs);
    child.on('error', reject);
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (code !== 0 && code !== null && stderr && !/SIGKILL|^$/.test(stderr)) {
        reject(new Error(`child failed (${code}): ${stderr}`));
        return;
      }
      resolve({ code, stdout, ms: performance.now() - started });
    });
  });
}

function assertComplete(file: string): void {
  const db = openStore(file, { readonly: true });
  try {
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    expect(count('SELECT count(*) AS n FROM store_meta WHERE setup_completed = 1')).toBe(1);
    expect(count('SELECT count(*) AS n FROM register WHERE active = 1')).toBe(1);
    expect(count("SELECT count(*) AS n FROM app_user WHERE role = 'owner' AND active = 1")).toBe(1);
    expect(count('SELECT count(*) AS n FROM recovery_code WHERE consumed_utc IS NULL')).toBe(1);
    expect(count("SELECT count(*) AS n FROM audit_entry WHERE event = 'store.created'")).toBe(1);
    expect(
      count("SELECT count(*) AS n FROM operation_result WHERE type = 'setup.createStore'"),
    ).toBe(1);
    expect(verifyChain(db).ok).toBe(true);
  } finally {
    db.close();
  }
}

/** The startup rules, then the AC-103 checks. Returns whether a store is active. */
function checkAfterCrash(root: string): boolean {
  cleanPending(root);
  const stores = path.join(root, 'stores');
  const folders = existsSync(stores) ? readdirSync(stores) : [];
  expect(folders.filter((n) => n.startsWith('.pending-'))).toEqual([]);
  for (const id of folders) assertComplete(path.join(stores, id, 'store.db'));
  const active = readMachineConfig(root);
  if (active) expect(folders).toContain(active.activeStoreId);
  return active !== null;
}

const tally = { active: 0, restart: 0 };

describe('setup interrupted at each R-4 step (AC-103, SC-003)', () => {
  it('the uninterrupted run completes and is the baseline', async () => {
    const root = mkdtempSync(path.join(work, 'base-'));
    const run = await runChild(root, 'none');
    expect(run.stdout).toContain('completed');
    expect(checkAfterCrash(root)).toBe(true);
  }, 30_000);

  for (const step of STEPS) {
    it(`killed after "${step}" ${CYCLES}× leaves no partial store`, async () => {
      for (let i = 0; i < CYCLES; i++) {
        const root = mkdtempSync(path.join(work, `${step}-`));
        const run = await runChild(root, step);
        expect(run.stdout).not.toContain('completed');
        const active = checkAfterCrash(root);
        // Before the rename nothing exists; after machine.json is written the store is active.
        if (['pending', 'migrated', 'committed', 'closed'].includes(step))
          expect(active).toBe(false);
        if (step === 'configured') expect(active).toBe(true);
        tally[active ? 'active' : 'restart']++;
        // Setup can always run again from the beginning when no store is active.
        if (!active) {
          expect((await runChild(root, 'none')).stdout).toContain('completed');
          expect(checkAfterCrash(root)).toBe(true);
        }
      }
    }, 300_000);
  }

  it(`killed at a random moment ${CYCLES}× leaves no partial store`, async () => {
    const calibration = await runChild(mkdtempSync(path.join(work, 'cal-')), 'none');
    for (let i = 0; i < CYCLES; i++) {
      const root = mkdtempSync(path.join(work, 'random-'));
      await runChild(root, 'none', Math.random() * calibration.ms);
      tally[checkAfterCrash(root) ? 'active' : 'restart']++;
    }
    console.info(`fault tally: ${JSON.stringify(tally)}`);
  }, 300_000);
});
