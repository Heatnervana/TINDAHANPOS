// T027a: interrupted user creation (SC-003; AC-201; idempotency invariant). `npm run fault`.
// A child process signs the owner in and runs user.create, and is killed 20 times at each point:
// after the user row, after the audit entry and after the operation_result row (all inside the
// transaction), and after the command returned (after COMMIT). Then 20 kills at random moments
// around the command. After every kill the store must hold either the whole user (user row,
// user.created audit entry, operation_result) or none of it, pass integrity_check and verify its
// audit chain. Then the same request is sent again with the same opId: the user must exist exactly
// once afterwards. A process kill is not a power cut; T027b repeats this as a VM power-off on ENV-A.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { newUuidV7 } from '@tindahanpos/contracts';
import { systemClock } from '@tindahanpos/domain';
import { createStore, createStoreRuntime, readMachineConfig } from '@tindahanpos/service';
import { openStore, verifyChain } from '@tindahanpos/store-sqlite';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const CYCLES = 20;
const KILL_POINTS = ['user', 'audit', 'result', 'committed'] as const;
const OWNER_PASSWORD = 'fault-owner-pass';
const repo = path.resolve(import.meta.dirname, '../..');
const work = mkdtempSync(path.join(tmpdir(), 'tindahanpos-fault-user-'));
const base = path.join(work, 'base');
const childFile = path.join(
  repo,
  'node_modules',
  '.cache',
  'tindahanpos-fault-user',
  'user-create-child.mjs',
);

beforeAll(async () => {
  await build({
    configFile: false,
    logLevel: 'silent',
    ssr: { noExternal: true, external: ['better-sqlite3'] },
    build: {
      ssr: path.join(import.meta.dirname, 'user-create-child.ts'),
      outDir: path.dirname(childFile),
      emptyOutDir: true,
      minify: false,
      rollupOptions: { output: { entryFileNames: 'user-create-child.mjs', format: 'es' } },
    },
  });
  // One set-up store, copied for every run.
  createStore({ root: base, appVersion: '0.0.0-fault', clock: systemClock }, newUuidV7(), {
    business: { name: 'Fault Store', address: 'Synthetic address' },
    register: { name: 'Counter 1', number: 1 },
    owner: { displayName: 'Fault Owner', username: 'faultowner', password: OWNER_PASSWORD },
  });
}, 60_000);

afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 3 }));

interface Run {
  stdout: string;
  steps: Array<{ step: string; at: number }>;
}

let runs = 0;

function runChild(root: string, killAt: string, opId: string, killAfterMs?: number): Promise<Run> {
  return new Promise((resolve, reject) => {
    const markers = path.join(work, `markers-${++runs}.txt`);
    const child = spawn(
      process.execPath,
      [childFile, root, killAt, opId, markers, OWNER_PASSWORD],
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

function storeFile(root: string): string {
  const active = readMachineConfig(root);
  if (!active) throw new Error('no active store');
  return path.join(root, 'stores', active.activeStoreId, 'store.db');
}

/** All of the user or none of it. Returns whether the user exists. */
function checkAfterCrash(root: string, opId: string): boolean {
  const db = openStore(storeFile(root), { readonly: true });
  try {
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(verifyChain(db).ok).toBe(true);
    const count = (sql: string, ...params: string[]) =>
      (db.prepare(sql).get(...params) as { n: number }).n;
    const users = count("SELECT count(*) AS n FROM app_user WHERE username = 'faultcashier'");
    const audits = count("SELECT count(*) AS n FROM audit_entry WHERE event = 'user.created'");
    const results = count('SELECT count(*) AS n FROM operation_result WHERE op_id = ?', opId);
    expect([users, audits, results]).toSatisfy(
      (v: number[]) => v.every((n) => n === 0) || v.every((n) => n === 1),
    );
    return users === 1;
  } finally {
    db.close();
  }
}

/** The client's retry after the crash: same opId, same request. Afterwards the user exists once. */
function retry(root: string, opId: string): void {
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
        result?: { session?: { token: string }; userId?: string };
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
      type: 'user.create',
      session: token,
      payload: {
        displayName: 'Fault Cashier',
        username: 'faultcashier',
        role: 'cashier',
        secret: '2580',
      },
    });
    expect(res.status).toBe('ok');
    runtime.close();
  } finally {
    db.close();
  }
  expect(checkAfterCrash(root, opId)).toBe(true);
}

function freshRoot(prefix: string): string {
  const root = mkdtempSync(path.join(work, prefix));
  cpSync(base, root, { recursive: true });
  return root;
}

const tally = { created: 0, nothing: 0 };

describe('user.create interrupted (T027a, SC-003)', () => {
  it('the uninterrupted run creates the user', async () => {
    const root = freshRoot('none-');
    const opId = newUuidV7();
    expect((await runChild(root, 'none', opId)).stdout).toContain('completed');
    expect(checkAfterCrash(root, opId)).toBe(true);
  }, 30_000);

  for (const point of KILL_POINTS) {
    it(`killed at "${point}" ${CYCLES}× leaves all of the user or none, and a retry creates it once`, async () => {
      for (let i = 0; i < CYCLES; i++) {
        const root = freshRoot(`${point}-`);
        const opId = newUuidV7();
        const run = await runChild(root, point, opId);
        expect(run.stdout).not.toContain('completed');
        const created = checkAfterCrash(root, opId);
        // Inside the transaction nothing survives; after COMMIT everything does.
        expect(created).toBe(point === 'committed');
        tally[created ? 'created' : 'nothing']++;
        retry(root, opId);
      }
    }, 300_000);
  }

  it(`killed at a random moment ${CYCLES}× leaves all of the user or none`, async () => {
    const calibration = await runChild(freshRoot('cal-'), 'none', newUuidV7());
    const at = (step: string) => calibration.steps.find((s) => s.step === step)?.at ?? 0;
    const start = at('start');
    // From just before sign-in finishes to just after user.create returned.
    const from = Math.max(0, at('signedIn') - start - 30);
    const to = at('returned') - start + 10;
    const landed: Record<string, number> = {};
    for (let i = 0; i < CYCLES; i++) {
      const root = freshRoot('random-');
      const opId = newUuidV7();
      const run = await runChild(root, 'none', opId, from + Math.random() * (to - from));
      const where = run.stdout.includes('completed')
        ? 'completed'
        : `after ${run.steps.at(-1)?.step ?? 'none'}`;
      landed[where] = (landed[where] ?? 0) + 1;
      tally[checkAfterCrash(root, opId) ? 'created' : 'nothing']++;
      retry(root, opId);
    }
    console.info(
      `user.create random kills landed: ${JSON.stringify(landed)}; outcomes: ${JSON.stringify(tally)}`,
    );
    expect(Object.keys(landed).length).toBeGreaterThanOrEqual(2);
  }, 300_000);
});
