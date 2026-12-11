// Shared parts of the sale and print fault harnesses (S2/T021, T029): the base store, the child
// runner, the checks after a kill and the client's retry. Synthetic data only.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { newUuidV7 } from '@tindahanpos/contracts';
import { systemClock } from '@tindahanpos/domain';
import {
  createStore,
  createStoreRuntime,
  readMachineConfig,
  type PrintRequest,
} from '@tindahanpos/service';
import { openStore, verifyChain, type Db } from '@tindahanpos/store-sqlite';
import { build } from 'vite';
import { expect } from 'vitest';
import { salePayload } from './sale-payload.ts';

export { salePayload };

export const OWNER_PASSWORD = 'fault-owner-pass';
const repo = path.resolve(import.meta.dirname, '../..');
export const childFile = path.join(
  repo,
  'node_modules',
  '.cache',
  'tindahanpos-fault-sale',
  'sale-child.mjs',
);

export async function buildChild(): Promise<void> {
  await build({
    configFile: false,
    logLevel: 'silent',
    ssr: { noExternal: true, external: ['better-sqlite3'] },
    build: {
      ssr: path.join(import.meta.dirname, 'sale-child.ts'),
      outDir: path.dirname(childFile),
      emptyOutDir: true,
      minify: false,
      target: 'node24',
      rollupOptions: { output: { entryFileNames: 'sale-child.mjs', format: 'es' } },
    },
  });
}

export function storeFile(root: string): string {
  const active = readMachineConfig(root);
  if (!active) throw new Error('no active store');
  return path.join(root, 'stores', active.activeStoreId, 'store.db');
}

type Send = (request: Record<string, unknown>) => {
  status: string;
  result?: Record<string, unknown> & { session?: { token: string } };
  error?: { code: string };
};

/** A runtime on the store with the owner signed in; the printer records what it was sent. */
export function openWithOwner(root: string) {
  const db = openStore(storeFile(root));
  const printed: PrintRequest[] = [];
  const runtime = createStoreRuntime({
    db,
    kind: 'real',
    deps: { root, appVersion: '0.0.0-fault', clock: systemClock },
    printer: () => ({
      print: (r) => {
        printed.push(r);
        return Promise.resolve({ state: 'printed' as const });
      },
    }),
  });
  const send: Send = (request) =>
    runtime.dispatch({ v: 1, ...request }, { webContentsId: 1 }) as ReturnType<Send>;
  const owner = db.prepare("SELECT user_id FROM app_user WHERE role = 'owner'").get() as {
    user_id: string;
  };
  const token = send({
    opId: newUuidV7(),
    type: 'auth.signIn',
    payload: { userId: owner.user_id, secret: OWNER_PASSWORD },
  }).result?.session?.token;
  if (!token) throw new Error('sign-in failed');
  return { db, runtime, send, token, printed };
}

/** One store with a product (opening stock 1,000), an open shift and one completed sale (no. 1). */
export async function makeBase(base: string): Promise<void> {
  createStore({ root: base, appVersion: '0.0.0-fault', clock: systemClock }, newUuidV7(), {
    business: { name: 'Fault Store', address: 'Synthetic address' },
    register: { name: 'Counter 1', number: 1 },
    owner: { displayName: 'Fault Owner', username: 'faultowner', password: OWNER_PASSWORD },
  });
  const s = openWithOwner(base);
  try {
    const w = (type: string, payload: unknown) => {
      const r = s.send({ opId: newUuidV7(), type, session: s.token, payload });
      if (r.status !== 'ok') throw new Error(`${type}: ${JSON.stringify(r)}`);
      return r;
    };
    w('product.create', {
      name: 'Fault Noodles',
      sellType: 'piece',
      price: 1500,
      taxClass: 'taxable',
      scpwdEligible: true,
      barcodes: [],
      openingStockMilli: 1_000_000,
    });
    w('shift.open', { float: 50000 });
    w('sale.complete', salePayload(s.db));
    await s.runtime.printIdle();
  } finally {
    s.runtime.close();
    s.db.close();
  }
}

export function freshRoot(work: string, base: string, prefix: string): string {
  const root = mkdtempSync(path.join(work, prefix));
  cpSync(base, root, { recursive: true });
  return root;
}

export interface Run {
  stdout: string;
  steps: Array<{ step: string; at: number }>;
}

let runs = 0;
export function runChild(
  work: string,
  root: string,
  killAt: string,
  opId: string,
  killAfterMs?: number,
): Promise<Run> {
  return new Promise((resolve, reject) => {
    const markers = path.join(work, `markers-${++runs}.txt`);
    const child = spawn(
      process.execPath,
      [childFile, root, killAt, opId, markers, OWNER_PASSWORD],
      {
        cwd: repo,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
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

const n = (db: Db, sql: string, ...params: unknown[]) =>
  (db.prepare(sql).get(...params) as { n: number }).n;

/**
 * The invariants after a kill: the store and its audit chain are whole; the sale of this opId is all
 * there or not at all; the numbers have no gap; stock, payments and shift cash agree with the sales;
 * at most one copy per sale is not a reprint. Returns whether the sale was saved and its job state.
 */
export function checkAfterCrash(
  root: string,
  opId: string,
): { saved: boolean; jobState: string | null } {
  const db = openStore(storeFile(root), { readonly: true });
  try {
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(verifyChain(db).ok).toBe(true);
    const sale = db.prepare('SELECT sale_id FROM sale WHERE op_id = ?').get(opId) as
      { sale_id: string } | undefined;
    const id = sale?.sale_id ?? '';
    const parts = [
      sale ? 1 : 0,
      n(db, 'SELECT count(*) AS n FROM sale_line WHERE sale_id = ?', id),
      n(
        db,
        'SELECT count(*) AS n FROM stock_movement m JOIN sale_line l USING (sale_line_id) WHERE l.sale_id = ?',
        id,
      ),
      n(db, 'SELECT count(*) AS n FROM sale_payment WHERE sale_id = ?', id),
      n(db, "SELECT count(*) AS n FROM print_job WHERE sale_id = ? AND copy = 'original'", id),
      n(db, 'SELECT count(*) AS n FROM till_result WHERE sale_id = ?', id),
      n(
        db,
        "SELECT count(*) AS n FROM audit_entry WHERE event = 'sale.completed' AND target = ?",
        `sale:${id}`,
      ),
      n(db, 'SELECT count(*) AS n FROM operation_result WHERE op_id = ?', opId),
    ];
    expect(parts).toSatisfy((v: number[]) => v.every((x) => x === 0) || v.every((x) => x === 1));
    // The series: 1..N without a gap, and the next number is N + 1.
    const nos = (
      db.prepare('SELECT sale_no FROM sale ORDER BY sale_no').all() as Array<{ sale_no: number }>
    ).map((r) => r.sale_no);
    expect(nos).toEqual(nos.map((_, i) => i + 1));
    expect(n(db, 'SELECT next_no AS n FROM sale_series')).toBe(nos.length + 1);
    // Stock = opening − everything sold; cash payments = the sales' cash; one original per sale.
    expect(n(db, 'SELECT sum(qty_milli) AS n FROM stock_movement')).toBe(
      1_000_000 - n(db, 'SELECT ifnull(sum(qty_milli), 0) AS n FROM sale_line'),
    );
    expect(
      n(
        db,
        "SELECT ifnull(sum(amount - change_given), 0) AS n FROM sale_payment WHERE kind = 'cash'",
      ),
    ).toBe(n(db, 'SELECT ifnull(sum(cash_received - change_given), 0) AS n FROM sale'));
    expect(
      n(
        db,
        "SELECT count(*) AS n FROM (SELECT sale_id FROM print_job WHERE copy = 'original' GROUP BY sale_id HAVING count(*) > 1)",
      ),
    ).toBe(0);
    const job = sale
      ? (db
          .prepare("SELECT state FROM print_job WHERE sale_id = ? AND copy = 'original'")
          .get(id) as { state: string })
      : null;
    return { saved: sale !== undefined, jobState: job?.state ?? null };
  } finally {
    db.close();
  }
}

/**
 * The client's retry after the crash (a restart, then the same opId and request): the stored sale
 * or a new one, never two. Returns what the restarted print queue sent to the printer.
 */
export async function retry(root: string, opId: string): Promise<PrintRequest[]> {
  const s = openWithOwner(root);
  try {
    const first = s.send({
      opId,
      type: 'sale.complete',
      session: s.token,
      payload: salePayload(s.db),
    });
    expect(first.status).toBe('ok');
    expect(first.result?.['saleNo']).toBe(2);
    const again = s.send({
      opId,
      type: 'sale.complete',
      session: s.token,
      payload: salePayload(s.db),
    });
    expect(again).toEqual(first);
    await s.runtime.printIdle();
    return s.printed;
  } finally {
    s.runtime.close();
    s.db.close();
  }
}
