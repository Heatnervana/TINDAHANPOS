// S2/T031: receipt and print commands (spec US4 FR-030–FR-034; contracts print.retry,
// receipt.reprint, print.jobs, receipt.preview). A reprint is a new job marked REPRINT, made from the
// saved sale; one opId makes at most one reprint. Cashiers handle their own sales only.
import { COMMANDS, newUuidV7 } from '@tindahanpos/contracts';
import { can, renderReceipt, type Clock } from '@tindahanpos/domain';
import { authorize } from '../auth/credentials.ts';
import { defineCommand } from '../bus.ts';
import { receiptOf, type PrintQueue } from '../jobs/print.ts';
import { Rejection } from '../rejection.ts';
import { assertCanRead, loadSale } from './sale.ts';
import { readSalesSettings } from './sales-settings.ts';

export function receiptCommands(clock: Clock, queue: Pick<PrintQueue, 'wake' | 'retry'>) {
  return [
    defineCommand({
      type: 'print.retry',
      kind: 'W',
      payload: COMMANDS['print.retry'].payload,
      execute: (args) => {
        const job = args.db
          .prepare(
            `SELECT j.state, j.sale_id, s.user_id FROM print_job j JOIN sale s USING (sale_id)
             WHERE j.job_id = ?`,
          )
          .get(args.payload.jobId) as
          { state: string; sale_id: string; user_id: string } | undefined;
        if (!job) throw new Rejection('NOT_FOUND', 'No such print job');
        assertCanRead(args, { userId: job.user_id, saleId: job.sale_id });
        if (job.state !== 'failed')
          throw new Rejection(
            'PRINT_NOT_RETRYABLE',
            'Only a receipt that did not print can be retried',
            {
              details: { state: job.state },
            },
          );
        const jobId = args.payload.jobId;
        args.onCommit(() => queue.retry(jobId));
        return { state: 'failed' as const };
      },
    }),
    defineCommand({
      type: 'receipt.reprint',
      kind: 'W',
      payload: COMMANDS['receipt.reprint'].payload,
      execute: (args) => {
        const sale = loadSale(args.db, args.payload.saleId);
        if (!sale) throw new Rejection('NOT_FOUND', 'No such sale');
        const actor = assertCanRead(args, sale);
        const follows = args.db
          .prepare(
            `SELECT job_id FROM print_job WHERE sale_id = ? AND state = 'unknown'
             ORDER BY created_utc DESC, rowid DESC LIMIT 1`,
          )
          .get(sale.saleId) as { job_id: string } | undefined;
        const now = clock.nowMs();
        const nowIso = new Date(now).toISOString();
        const jobId = newUuidV7(now);
        args.db
          .prepare(
            `INSERT INTO print_job (job_id, sale_id, copy, state, attempts, follows_job_id,
               requested_by, op_id, created_utc, updated_utc)
             VALUES (?, ?, 'reprint', 'pending', 0, ?, ?, ?, ?, ?)`,
          )
          .run(
            jobId,
            sale.saleId,
            follows?.job_id ?? null,
            actor.userId,
            args.opId ?? jobId,
            nowIso,
            nowIso,
          );
        args.audit({
          event: 'receipt.reprinted',
          result: 'ok',
          actorUserId: actor.userId,
          target: `sale:${sale.saleId}`,
          detail: {
            saleId: sale.saleId,
            saleNo: sale.saleNo,
            jobId,
            followsJobId: follows?.job_id ?? null,
          },
        });
        args.onCommit(() => queue.wake());
        return { jobId };
      },
    }),
    defineCommand({
      type: 'print.jobs',
      kind: 'R',
      payload: COMMANDS['print.jobs'].payload,
      execute: (args) => {
        const actor = authorize(args, 'sale.sell');
        const anyone = can(actor.role, 'receipt.reprintAny');
        const saleId = args.payload.saleId ?? null;
        const rows = args.db
          .prepare(
            `SELECT j.job_id, j.sale_id, s.sale_no, j.copy, j.state, j.attempts, j.last_error
             FROM print_job j JOIN sale s USING (sale_id)
             WHERE (? IS NULL OR j.sale_id = ?) AND (? = 1 OR s.user_id = ?)
             ORDER BY CASE j.state WHEN 'failed' THEN 0 WHEN 'unknown' THEN 1 WHEN 'printing' THEN 2
               WHEN 'pending' THEN 3 ELSE 4 END, s.sale_no, j.created_utc
             LIMIT 100`,
          )
          .all(saleId, saleId, anyone ? 1 : 0, actor.userId) as Array<{
          job_id: string;
          sale_id: string;
          sale_no: number;
          copy: 'original' | 'reprint';
          state: 'pending' | 'printing' | 'printed' | 'failed' | 'unknown';
          attempts: number;
          last_error: string | null;
        }>;
        return rows.map((r) => ({
          jobId: r.job_id,
          saleId: r.sale_id,
          saleNo: r.sale_no,
          copy: r.copy,
          state: r.state,
          attempts: r.attempts,
          lastError: r.last_error,
        }));
      },
    }),
    defineCommand({
      type: 'receipt.preview',
      kind: 'R',
      payload: COMMANDS['receipt.preview'].payload,
      execute: (args) => {
        const sale = loadSale(args.db, args.payload.saleId);
        if (!sale) throw new Rejection('NOT_FOUND', 'No such sale');
        assertCanRead(args, sale);
        const { paperWidth } = readSalesSettings(args.db);
        const copy =
          args.payload.copy === 'original'
            ? ({ kind: 'original' } as const)
            : ({ kind: 'reprint', atUtc: new Date(clock.nowMs()).toISOString() } as const);
        return { lines: renderReceipt(receiptOf(sale), paperWidth, copy) };
      },
    }),
  ];
}
