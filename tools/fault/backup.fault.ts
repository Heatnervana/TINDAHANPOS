// T061: interrupted backup (SC-003; AC-702; research R-10). `npm run fault`.
// A child process runs backup.now on a copy of a store with 5 000 audit entries and is killed 20 times
// at each step (copy written, copy checked, final name given, record written, committed), then 20
// times at random moments over the measured run. After every kill:
// - the store passes integrity_check, its audit chain verifies, and it holds the backup's record and
//   audit entry only if the command committed;
// - a file under a final name is always a complete copy that passes integrity_check, with the store's
//   rows as they were (nothing half-written ever has a final name);
// - a recorded backup's file exists;
// - the client's retry with the same opId then finishes: a stored result, or a new verified backup.
// A process kill is not a power cut: the OS still flushes its cache. The power-off run is ENV-A.
import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { newUuidV7 } from '@tindahanpos/contracts';
import { systemClock } from '@tindahanpos/domain';
import { createStore, createStoreRuntime, readMachineConfig } from '@tindahanpos/service';
import { AuditWriter, openStore, tableCounts, verifyChain } from '@tindahanpos/store-sqlite';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const CYCLES = 20;
const KILL_POINTS = ['copied', 'verified', 'renamed', 'recorded', 'committed'] as const;
const OWNER_PASSWORD = 'fault-owner-pass';
const repo = path.resolve(import.meta.dirname, '../..');
const work = mkdtempSync(path.join(tmpdir(), 'tindahanpos-fault-backup-'));
const base = path.join(work, 'base');
const childFile = path.join(
  repo,
  'node_modules',
  '.cache',
  'tindahanpos-fault-backup',
  'backup-child.mjs',
);
let baseCounts: Record<string, number> = {};
let baseVersion = 0;

beforeAll(async () => {
  await build({
    configFile: false,
    logLevel: 'silent',
    ssr: { noExternal: true, external: ['better-sqlite3'] },
    build: {
      ssr: path.join(import.meta.dirname, 'backup-child.ts'),
      outDir: path.dirname(childFile),
      emptyOutDir: true,
      minify: false,
      rollupOptions: { output: { entryFileNames: 'backup-child.mjs', format: 'es' } },
    },
  });
  createStore({ root: base, appVersion: '0.0.0-fault', clock: systemClock }, newUuidV7(), {
    business: { name: 'Fault Store', address: 'Synthetic address' },
    register: { name: 'Counter 1', number: 1 },
    owner: { displayName: 'Fault Owner', username: 'faultowner', password: OWNER_PASSWORD },
  });
  // Enough history that the copy takes a measurable time.
  const db = openStore(storeFile(base));
  const writer = new AuditWriter(db, systemClock);
  db.transaction(() => {
    for (let i = 0; i < 5000; i++)
      writer.append({ event: 'settings.changed', result: 'ok', detail: { filler: i } });
  })();
  baseCounts = tableCounts(db);
  baseVersion = db.pragma('user_version', { simple: true }) as number;
  db.close();
}, 120_000);

afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 3 }));

function storeFile(root: string): string {
  const active = readMachineConfig(root);
  if (!active) throw new Error('no active store');
  return path.join(root, 'stores', active.activeStoreId, 'store.db');
}

interface Run {
  stdout: string;
  steps: Array<{ step: string; at: number }>;
}
let runs = 0;

function runChild(
  root: string,
  dest: string,
  killAt: string,
  opId: string,
  killAfterMs?: number,
): Promise<Run> {
  return new Promise((resolve, reject) => {
    const markers = path.join(work, `markers-${++runs}.txt`);
    const child = spawn(
      process.execPath,
      [childFile, root, killAt, opId, dest, markers, OWNER_PASSWORD],
      { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] },
    );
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
      if (code !== 0 && code !== null && stderr.trim()) {
        reject(new Error(`child failed (${code}): ${stderr}`));
        return;
      }
      const steps = existsSync(markers)
        ? readFileSync(markers, 'utf8')
            .trim()
            .split('\n')
            .map((line) => {
              const [step = '', at = '0'] = line.split(' ');
              return { step, at: Number(at) };
            })
        : [];
      resolve({ stdout, steps });
    });
  });
}

const finalFiles = (dest: string) => readdirSync(dest).filter((f) => !f.startsWith('.'));

/** The invariants after a kill. Returns whether the backup was recorded. */
function checkAfterCrash(root: string, dest: string): boolean {
  const db = openStore(storeFile(root), { readonly: true });
  let recorded: Array<{ path: string }>;
  try {
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(verifyChain(db).ok).toBe(true);
    recorded = db.prepare("SELECT path FROM backup_record WHERE kind = 'manual'").all() as Array<{
      path: string;
    }>;
    const audited = (
      db.prepare("SELECT count(*) AS n FROM audit_entry WHERE event = 'backup.created'").get() as {
        n: number;
      }
    ).n;
    expect(audited).toBe(recorded.length);
  } finally {
    db.close();
  }
  for (const r of recorded) expect(existsSync(r.path)).toBe(true);
  for (const name of finalFiles(dest)) {
    // Opened read-only: a final-named file must be a whole, self-contained copy.
    const copy = openStore(path.join(dest, name), { readonly: true });
    try {
      // The copy is the store at the moment of the backup: after the run's own sign-in, so the
      // history may have grown; the people and the schema are the same, and the chain verifies.
      expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
      expect(verifyChain(copy).ok).toBe(true);
      const counts = tableCounts(copy);
      expect(counts['app_user']).toBe(baseCounts['app_user']);
      expect(counts['audit_entry'] ?? 0).toBeGreaterThanOrEqual(baseCounts['audit_entry'] ?? 0);
      expect(copy.pragma('user_version', { simple: true })).toBe(baseVersion);
    } finally {
      copy.close();
    }
  }
  return recorded.length === 1;
}

/** The client's retry after the crash: same opId. Afterwards exactly one backup is recorded. */
function retry(root: string, dest: string, opId: string): void {
  const db = openStore(storeFile(root));
  try {
    const runtime = createStoreRuntime({
      db,
      kind: 'real',
      deps: { root, appVersion: '0.0.0-fault', clock: systemClock },
    });
    const send = (request: Record<string, unknown>) =>
      runtime.dispatch({ v: 1, ...request }, { webContentsId: 1 }) as {
        status: string;
        result?: { session?: { token: string }; path?: string };
      };
    const owner = db.prepare("SELECT user_id FROM app_user WHERE role = 'owner'").get() as {
      user_id: string;
    };
    const token = send({
      opId: newUuidV7(),
      type: 'auth.signIn',
      payload: { userId: owner.user_id, secret: OWNER_PASSWORD },
    }).result?.session?.token;
    const res = send({
      opId,
      type: 'backup.now',
      session: token,
      payload: { destinationDir: dest },
    });
    expect(res.status).toBe('ok');
    expect(existsSync(res.result?.path ?? '')).toBe(true);
    runtime.close();
  } finally {
    db.close();
  }
  expect(checkAfterCrash(root, dest)).toBe(true);
}

function fresh(prefix: string): { root: string; dest: string } {
  const root = mkdtempSync(path.join(work, prefix));
  cpSync(base, root, { recursive: true });
  const dest = path.join(root, 'usb');
  mkdirSync(dest);
  return { root, dest };
}

const tally = { recorded: 0, nothing: 0, orphanFinal: 0 };

describe('backup interrupted (T061, SC-003, AC-702)', () => {
  it('the uninterrupted run makes one verified, recorded backup', async () => {
    const { root, dest } = fresh('none-');
    expect((await runChild(root, dest, 'none', newUuidV7())).stdout).toContain('completed');
    expect(checkAfterCrash(root, dest)).toBe(true);
    expect(finalFiles(dest)).toHaveLength(1);
  }, 60_000);

  for (const point of KILL_POINTS) {
    it(`killed at "${point}" ${CYCLES}× keeps the store whole and never leaves a broken file under a final name`, async () => {
      for (let i = 0; i < CYCLES; i++) {
        const { root, dest } = fresh(`${point}-`);
        const opId = newUuidV7();
        const run = await runChild(root, dest, point, opId);
        expect(run.stdout).not.toContain('completed');
        const recorded = checkAfterCrash(root, dest);
        expect(recorded).toBe(point === 'committed');
        // Before the rename only the hidden partial may exist; from the rename on, the final file.
        expect(finalFiles(dest)).toHaveLength(
          ['renamed', 'recorded', 'committed'].includes(point) ? 1 : 0,
        );
        if (!recorded && finalFiles(dest).length > 0) tally.orphanFinal++;
        tally[recorded ? 'recorded' : 'nothing']++;
        retry(root, dest, opId);
      }
    }, 600_000);
  }

  it(`killed at a random moment ${CYCLES}× keeps the same guarantees`, async () => {
    const calibration = await runChild(
      fresh('cal-').root,
      fresh('cal2-').dest,
      'none',
      newUuidV7(),
    );
    const at = (step: string) => calibration.steps.find((s) => s.step === step)?.at ?? 0;
    const start = at('start');
    const from = Math.max(0, at('signedIn') - start - 10);
    const to = at('returned') - start + 20;
    const landed: Record<string, number> = {};
    for (let i = 0; i < CYCLES; i++) {
      const { root, dest } = fresh('random-');
      const opId = newUuidV7();
      const run = await runChild(root, dest, 'none', opId, from + Math.random() * (to - from));
      const where = run.stdout.includes('completed')
        ? 'completed'
        : `after ${run.steps.at(-1)?.step ?? 'none'}`;
      landed[where] = (landed[where] ?? 0) + 1;
      const recorded = checkAfterCrash(root, dest);
      tally[recorded ? 'recorded' : 'nothing']++;
      retry(root, dest, opId);
    }
    console.log(
      `random kills landed: ${JSON.stringify(landed)}; window ${from}–${to} ms; tally ${JSON.stringify(tally)}`,
    );
    expect(Object.keys(landed).length).toBeGreaterThanOrEqual(2);
  }, 600_000);
});
