// S2/T021: interrupted sale completion (spec FR-024, AC-309, SC-004; research R-214). `npm run fault`.
// A child process signs the owner in and completes a sale; it is killed 20 times at each point
// (after the number was taken, after the first line, after the print job, after the stored result:
// all inside the transaction; and after COMMIT), so 100 kills, then 20 times at random moments.
// After every kill the sale of that opId is whole or absent, the series has no gap, and stock,
// payments and cash agree with the sales. The restarted client then resends the same opId: it gets
// the stored sale, or a new one, never two. Also: 1,000 repeats of one completion make one sale.
// A process kill is not a power cut; the power-off run is ENV-A.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { newUuidV7 } from '@tindahanpos/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildChild,
  checkAfterCrash,
  freshRoot,
  makeBase,
  openWithOwner,
  retry,
  runChild,
  salePayload,
} from './sale-harness.ts';

const CYCLES = 20;
const KILL_POINTS = ['number', 'lines', 'job', 'result', 'committed'] as const;
const work = mkdtempSync(path.join(tmpdir(), 'tindahanpos-fault-sale-'));
const base = path.join(work, 'base');

beforeAll(async () => {
  await buildChild();
  await makeBase(base);
}, 120_000);

afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 3 }));

const tally = { saved: 0, nothing: 0 };

describe('sale.complete interrupted (S2/T021, SC-004)', () => {
  it('the uninterrupted run saves and prints the sale', async () => {
    const root = freshRoot(work, base, 'none-');
    const opId = newUuidV7();
    expect((await runChild(work, root, 'none', opId)).stdout).toContain('completed');
    expect(checkAfterCrash(root, opId)).toEqual({ saved: true, jobState: 'printed' });
  }, 30_000);

  for (const point of KILL_POINTS) {
    it(`killed at "${point}" ${CYCLES}× leaves the whole sale or none; a retry gives one sale`, async () => {
      for (let i = 0; i < CYCLES; i++) {
        const root = freshRoot(work, base, `${point}-`);
        const opId = newUuidV7();
        const run = await runChild(work, root, point, opId);
        expect(run.stdout).not.toContain('completed');
        const { saved } = checkAfterCrash(root, opId);
        // Inside the transaction nothing survives; after COMMIT everything does.
        expect(saved).toBe(point === 'committed');
        tally[saved ? 'saved' : 'nothing']++;
        const printed = await retry(root, opId);
        // The restart prints the original once: it was pending (never claimed) in every case.
        expect(printed.map((r) => r.copy)).toEqual(['original']);
        expect(checkAfterCrash(root, opId)).toEqual({ saved: true, jobState: 'printed' });
      }
    }, 300_000);
  }

  it(`killed at a random moment ${CYCLES}× leaves the whole sale or none`, async () => {
    const calibration = await runChild(work, freshRoot(work, base, 'cal-'), 'none', newUuidV7());
    const at = (step: string) => calibration.steps.find((s) => s.step === step)?.at ?? 0;
    const start = at('start');
    const from = Math.max(0, at('signedIn') - start - 30);
    const to = at('printed') - start + 10;
    const landed: Record<string, number> = {};
    for (let i = 0; i < CYCLES; i++) {
      const root = freshRoot(work, base, 'random-');
      const opId = newUuidV7();
      const run = await runChild(work, root, 'none', opId, from + Math.random() * (to - from));
      const where = run.stdout.includes('completed')
        ? 'completed'
        : `after ${run.steps.at(-1)?.step ?? 'none'}`;
      landed[where] = (landed[where] ?? 0) + 1;
      const { saved } = checkAfterCrash(root, opId);
      tally[saved ? 'saved' : 'nothing']++;
      const printed = await retry(root, opId);
      // At most one original ever exists; an interrupted print is never printed again as one.
      expect(printed.filter((r) => r.copy === 'original').length).toBeLessThanOrEqual(1);
      checkAfterCrash(root, opId);
    }
    console.info(
      `sale.complete random kills landed: ${JSON.stringify(landed)}; outcomes: ${JSON.stringify(tally)}`,
    );
    expect(Object.keys(landed).length).toBeGreaterThanOrEqual(2);
  }, 300_000);

  it('1,000 repeats of one completion (same opId) make one sale, number, movement and job', () => {
    const root = freshRoot(work, base, 'repeat-');
    const s = openWithOwner(root);
    try {
      const opId = newUuidV7();
      const payload = salePayload(s.db);
      const first = s.send({ opId, type: 'sale.complete', session: s.token, payload });
      expect(first.status).toBe('ok');
      for (let i = 0; i < 999; i++)
        expect(s.send({ opId, type: 'sale.complete', session: s.token, payload })).toEqual(first);
      const count = (sql: string) => (s.db.prepare(sql).get() as { n: number }).n;
      expect(count('SELECT count(*) AS n FROM sale')).toBe(2);
      expect(count('SELECT count(*) AS n FROM stock_movement')).toBe(3);
      expect(count('SELECT count(*) AS n FROM print_job')).toBe(2);
      expect(count('SELECT next_no AS n FROM sale_series')).toBe(3);
    } finally {
      s.runtime.close();
      s.db.close();
    }
  }, 120_000);
});
