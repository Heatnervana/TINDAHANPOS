// S2/T029: a kill while a receipt is printing (spec AC-403, AC-407, FR-031; research R-214).
// `npm run fault`. The child completes a sale and is killed inside the printer, after the job was
// claimed as printing, 20 times. After every kill the sale is saved and its job is "printing"; at the
// next start the job becomes "unknown" (audited), it is never printed again on its own, and a copy
// made afterwards is a REPRINT: no sale ever has two copies not marked REPRINT.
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
  runChild,
} from './sale-harness.ts';

const CYCLES = 20;
const work = mkdtempSync(path.join(tmpdir(), 'tindahanpos-fault-print-'));
const base = path.join(work, 'base');

beforeAll(async () => {
  await buildChild();
  await makeBase(base);
}, 120_000);

afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 3 }));

describe('a receipt interrupted while printing (S2/T029, AC-407)', () => {
  it(`killed while printing ${CYCLES}×: unknown after start, never an original again`, async () => {
    for (let i = 0; i < CYCLES; i++) {
      const root = freshRoot(work, base, 'printing-');
      const opId = newUuidV7();
      const run = await runChild(work, root, 'printing', opId);
      expect(run.stdout).not.toContain('completed');
      expect(run.steps.map((s) => s.step)).toContain('printing');
      expect(checkAfterCrash(root, opId)).toEqual({ saved: true, jobState: 'printing' });

      // The next start: the job becomes unknown and is not printed.
      const s = openWithOwner(root);
      try {
        await s.runtime.printIdle();
        expect(s.printed).toEqual([]);
        const job = s.db
          .prepare(
            "SELECT j.job_id, j.state, s.sale_id FROM print_job j JOIN sale s USING (sale_id) WHERE s.op_id = ? AND j.copy = 'original'",
          )
          .get(opId) as { job_id: string; state: string; sale_id: string };
        expect(job.state).toBe('unknown');
        const audited = s.db
          .prepare(
            "SELECT count(*) AS n FROM audit_entry WHERE event = 'print.unknown' AND target = ?",
          )
          .get(`print:${job.job_id}`) as { n: number };
        expect(audited.n).toBe(1);
        // A retry of the job is refused; the next copy is a reprint that follows the unknown job.
        expect(
          s.send({
            opId: newUuidV7(),
            type: 'print.retry',
            session: s.token,
            payload: { jobId: job.job_id },
          }),
        ).toMatchObject({ error: { code: 'PRINT_NOT_RETRYABLE' } });
        const reprint = s.send({
          opId: newUuidV7(),
          type: 'receipt.reprint',
          session: s.token,
          payload: { saleId: job.sale_id },
        });
        expect(reprint.status).toBe('ok');
        await s.runtime.printIdle();
        expect(s.printed.map((r) => r.copy)).toEqual(['reprint']);
        expect(s.printed[0]!.lines.join('\n')).toContain('REPRINT');
      } finally {
        s.runtime.close();
        s.db.close();
      }
      checkAfterCrash(root, opId);
    }
  }, 300_000);
});
