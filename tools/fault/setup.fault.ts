// T027: interrupted first-run setup (AC-103, SC-003; research R-4). `npm run fault`.
// A child process runs setup and is killed 20 times at each R-4 step (one of them, `filled`, is
// inside the SQLite transaction, before COMMIT), then 20 more times at random moments between the
// first and last step of a measured run. The child writes a marker per step, so the report says
// where each random kill landed. After every kill the startup rules run
// (delete .pending-*, read machine.json) and the result must be one of:
//   - no active store, and setup can start again from the beginning; or
//   - an active store that is complete (store, register, owner, recovery code, audit, op result).
// Any store folder under a final name must be complete, whether or not machine.json names it.
// A process kill is not a power cut: the OS still flushes its cache. T027b repeats this as a VM
// power-off on ENV-A.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openStore, verifyChain } from '@tindahanpos/store-sqlite';
import { cleanPending, readMachineConfig, type BuildStep } from '@tindahanpos/service';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const CYCLES = 20;
const STEPS: BuildStep[] = [
  'pending',
  'migrated',
  'filled',
  'committed',
  'closed',
  'renamed',
  'configured',
];
const BEFORE_RENAME = new Set<string>(['pending', 'migrated', 'filled', 'committed', 'closed']);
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
  /** Steps the child reached, with their time in ms after the spawn. */
  steps: Array<{ step: string; at: number }>;
}

let runs = 0;

function runChild(root: string, killAt: BuildStep | 'none', killAfterMs?: number): Promise<Run> {
  return new Promise((resolve, reject) => {
    const spawnedAt = Date.now();
    const markers = path.join(work, `markers-${++runs}.txt`);
    const child = spawn(process.execPath, [childFile, root, killAt, markers], {
      cwd: repo,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timer: ReturnType<typeof setTimeout> | null = null;
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString();
      // Random kills are timed from the child's own start, so Node's start-up time does not blur them.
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
      resolve({ code, stdout, steps });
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
        if (BEFORE_RENAME.has(step)) expect(active).toBe(false);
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
    // Aim the kills at setup itself: from just before the first step to just after the last one,
    // measured from the child's start marker.
    const calibration = await runChild(mkdtempSync(path.join(work, 'cal-')), 'none');
    const at = (step: string) =>
      (calibration.steps.find((s) => s.step === step)?.at ?? 0) -
      (calibration.steps.find((s) => s.step === 'start')?.at ?? 0);
    const from = Math.max(0, at('pending') - 30);
    const to = at('configured') + 10;
    const landed: Record<string, number> = {};
    for (let i = 0; i < CYCLES; i++) {
      const root = mkdtempSync(path.join(work, 'random-'));
      const run = await runChild(root, 'none', from + Math.random() * (to - from));
      const last = run.steps.at(-1)?.step ?? 'none';
      const where = run.stdout.includes('completed') ? 'completed' : `after ${last}`;
      landed[where] = (landed[where] ?? 0) + 1;
      tally[checkAfterCrash(root) ? 'active' : 'restart']++;
    }
    console.info(
      `random kills landed: ${JSON.stringify(landed)}; outcomes: ${JSON.stringify(tally)}`,
    );
    // The kills must spread over setup, not all hit one moment.
    expect(Object.keys(landed).length).toBeGreaterThanOrEqual(3);
  }, 300_000);
});
