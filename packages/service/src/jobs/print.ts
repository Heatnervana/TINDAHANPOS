// S2/T031: the print queue (spec FR-030–FR-032; research R-204; data-model.md print_job). Jobs are
// saved with the sale (pending) and printed after the commit. A job is claimed (pending or failed →
// printing) in its own committed step before any byte is sent, so a job prints at most once per claim;
// printed and unknown are final. At start, jobs left printing become unknown. Printing never changes
// the sale.
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import path from 'node:path';
import {
  manilaBusinessDate,
  renderReceipt,
  type Clock,
  type ReceiptSale,
} from '@tindahanpos/domain';
import type { AuditWriter, Db } from '@tindahanpos/store-sqlite';
import { storesDir, trainingDir } from '../store-files.ts';
import { loadSale, type StoredSale } from '../commands/sale.ts';
import { readSalesSettings, type SalesSettings } from '../commands/sales-settings.ts';

export interface PrintRequest {
  jobId: string;
  saleId: string;
  saleNo: number;
  businessDate: string;
  copy: 'original' | 'reprint';
  width: 32 | 48;
  lines: string[];
}

/** printed: the printer took it all. failed: refused before any data. unknown: anything unclear. */
export type PrintOutcome =
  { state: 'printed' } | { state: 'failed'; error: string } | { state: 'unknown'; error: string };

export interface PrinterAdapter {
  print(request: PrintRequest): Promise<PrintOutcome>;
}

/** The receipt input from a saved sale (FR-028: only saved values). */
export function receiptOf(sale: StoredSale): ReceiptSale {
  return {
    saleNo: sale.saleNo,
    completedUtc: sale.completedUtc,
    header: {
      businessName: sale.header.businessName,
      tradeName: sale.header.tradeName,
      address: sale.header.address,
      registerName: sale.header.registerName,
      cashierName: sale.header.cashierName,
      kind: sale.header.kind,
    },
    taxStatus: sale.settings.taxStatus,
    lines: sale.lines.map((l) => ({
      name: l.name,
      unit: l.unit,
      qtyMilli: l.qtyMilli,
      unitPrice: l.unitPrice,
      gross: l.gross,
    })),
    gross: sale.gross,
    vatRemoved: sale.vatRemoved,
    discount: sale.discount,
    net: sale.net,
    ewallets: sale.ewallets,
    cashReceived: sale.cashReceived,
    change: sale.change,
    vatIncluded: sale.vatIncluded,
    vatExemptSales: sale.vatExemptSales,
    scpwd: sale.scpwd,
  };
}

const RECEIPT_KEEP_DAYS = 30;

/** The preview printer: the receipt text as a file under the data folder (FR-032). */
export function previewPrinter(dir: string): PrinterAdapter {
  return {
    async print(r) {
      const day = path.join(dir, r.businessDate);
      mkdirSync(day, { recursive: true });
      const name = `${String(r.saleNo).padStart(6, '0')}-${r.copy}-${r.jobId}.txt`;
      const partial = path.join(day, `${name}.partial`);
      const fd = openSync(partial, 'w');
      try {
        writeSync(fd, `${r.lines.join('\r\n')}\r\n`);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(partial, path.join(day, name));
      return { state: 'printed' };
    },
  };
}

/**
 * Deletes the receipt folders of stores that no longer exist (a training store that was reset or
 * deleted while its folder could not be removed): FR-032 keeps preview files 30 days at most.
 */
export function removeOrphanReceipts(root: string): void {
  const dir = path.join(root, 'receipts');
  let stores: string[];
  try {
    stores = readdirSync(dir);
  } catch {
    return;
  }
  for (const id of stores)
    if (
      !existsSync(path.join(storesDir(root), id)) &&
      !existsSync(path.join(trainingDir(root), id))
    )
      rmSync(path.join(dir, id), { recursive: true, force: true, maxRetries: 3 });
}

/** Deletes preview receipt folders older than 30 days (FR-032). */
export function cleanOldReceipts(dir: string, nowMs: number): void {
  const oldest = manilaBusinessDate(nowMs - RECEIPT_KEEP_DAYS * 86_400_000);
  let days: string[];
  try {
    days = readdirSync(dir);
  } catch {
    return;
  }
  for (const d of days)
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d < oldest)
      rmSync(path.join(dir, d), { recursive: true, force: true });
}

export interface PrintQueueOptions {
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  adapterFor: (settings: SalesSettings) => PrinterAdapter;
  onError?: (what: string, error: unknown) => void;
  /** Wait after a store error before the next try (review S2-P1). Default 5 s. */
  backoffMs?: number;
}

/** Lets timers and IPC run between jobs, so the queue never holds the event loop. */
const yieldTurn = () => new Promise<void>((r) => setImmediate(r));

export class PrintQueue {
  private readonly o: PrintQueueOptions;
  private running: Promise<void> | null = null;
  private again = false;
  private readonly retries: string[] = [];
  private stopped = false;
  private backoff: NodeJS.Timeout | null = null;

  constructor(options: PrintQueueOptions) {
    this.o = options;
  }

  /** At start: a job left printing may or may not have printed (FR-031, AC-403). */
  recoverAtStart(): void {
    const { db } = this.o;
    const left = db
      .prepare(
        `SELECT j.job_id, j.copy, s.sale_no FROM print_job j JOIN sale s USING (sale_id)
         WHERE j.state = 'printing'`,
      )
      .all() as Array<{ job_id: string; copy: string; sale_no: number }>;
    for (const j of left)
      db.transaction(() => {
        this.finish(j.job_id, { state: 'unknown', error: 'STOPPED_WHILE_PRINTING' }, j);
      }).immediate();
  }

  /** Looks for pending jobs (after a sale or reprint commits, and at start). */
  wake(): void {
    if (this.stopped) return;
    this.again = true;
    if (!this.running) this.start();
  }

  private start(): void {
    this.running = this.loop().finally(() => {
      this.running = null;
      // A wake that came while the loop was ending is not lost.
      if (this.again && !this.stopped) this.start();
    });
  }

  /** Prints a failed job again, as the original (AC-402). */
  retry(jobId: string): void {
    this.retries.push(jobId);
    this.wake();
  }

  /** Resolves when nothing is printing or waiting (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.running) await this.running;
  }

  stop(): void {
    this.stopped = true;
    if (this.backoff) clearTimeout(this.backoff);
    this.backoff = null;
  }

  private async loop(): Promise<void> {
    try {
      while (this.again && !this.stopped) {
        this.again = false;
        for (let next = this.next(); next && !this.stopped; next = this.next()) {
          if (!(await this.printOne(next))) return this.backOff();
          await yieldTurn();
        }
      }
    } catch (e) {
      this.o.onError?.('print.queue', e);
      this.backOff();
    }
  }

  /** A store error stopped this pass: try again later, never in a tight loop. */
  private backOff(): void {
    if (this.stopped || this.backoff) return;
    this.backoff = setTimeout(() => {
      this.backoff = null;
      this.wake();
    }, this.o.backoffMs ?? 5000);
    this.backoff.unref();
  }

  private next(): string | null {
    // A closed store (shutdown, a crash in tests) stops the queue.
    if (!this.o.db.open) {
      this.stopped = true;
      return null;
    }
    const retry = this.retries.shift();
    if (retry) return retry;
    const row = this.o.db
      .prepare(
        "SELECT job_id FROM print_job WHERE state = 'pending' ORDER BY created_utc, rowid LIMIT 1",
      )
      .get() as { job_id: string } | undefined;
    return row?.job_id ?? null;
  }

  private nowIso(): string {
    return new Date(this.o.clock.nowMs()).toISOString();
  }

  /** pending or failed → printing, committed on its own; false when another claim won. */
  private claim(jobId: string): boolean {
    return (
      this.o.db
        .prepare(
          `UPDATE print_job SET state = 'printing', attempts = attempts + 1, updated_utc = ?
           WHERE job_id = ? AND state IN ('pending', 'failed')`,
        )
        .run(this.nowIso(), jobId).changes === 1
    );
  }

  private finish(
    jobId: string,
    outcome: PrintOutcome,
    job: { copy: string; sale_no: number },
  ): void {
    const error = outcome.state === 'printed' ? null : outcome.error.slice(0, 200);
    this.o.db
      .prepare('UPDATE print_job SET state = ?, last_error = ?, updated_utc = ? WHERE job_id = ?')
      .run(outcome.state, error, this.nowIso(), jobId);
    if (outcome.state !== 'printed')
      this.o.audit.append({
        event: outcome.state === 'failed' ? 'print.failed' : 'print.unknown',
        result: 'failed',
        target: `print:${jobId}`,
        detail: { saleNo: job.sale_no, jobId, copy: job.copy, error: error ?? '' },
      });
  }

  /** Handles one job; false when a store error stopped it (the queue then backs off). */
  private async printOne(jobId: string): Promise<boolean> {
    const { db } = this.o;
    try {
      if (!this.claim(jobId)) return true;
      const job = db
        .prepare(
          `SELECT j.sale_id, j.copy, j.created_utc, s.sale_no FROM print_job j
           JOIN sale s USING (sale_id) WHERE j.job_id = ?`,
        )
        .get(jobId) as {
        sale_id: string;
        copy: 'original' | 'reprint';
        created_utc: string;
        sale_no: number;
      };
      let outcome: PrintOutcome;
      let request: PrintRequest;
      let adapter: PrinterAdapter;
      try {
        const sale = loadSale(db, job.sale_id)!;
        const settings = readSalesSettings(db);
        const copy =
          job.copy === 'original'
            ? ({ kind: 'original' } as const)
            : ({ kind: 'reprint', atUtc: job.created_utc } as const);
        request = {
          jobId,
          saleId: job.sale_id,
          saleNo: job.sale_no,
          businessDate: sale.businessDate,
          copy: job.copy,
          width: settings.paperWidth,
          lines: renderReceipt(receiptOf(sale), settings.paperWidth, copy),
        };
        adapter = this.o.adapterFor(settings);
      } catch (e) {
        // Nothing was sent yet: the job can be retried.
        this.o.onError?.('print.render', e);
        db.transaction(() =>
          this.finish(jobId, { state: 'failed', error: 'RENDER_FAILED' }, job),
        )();
        return true;
      }
      try {
        outcome = await adapter.print(request);
      } catch (e) {
        this.o.onError?.('print.send', e);
        outcome = { state: 'unknown', error: 'SEND_ERROR' };
      }
      if (this.stopped || !db.open) return true;
      db.transaction(() => this.finish(jobId, outcome, job))();
      return true;
    } catch (e) {
      this.o.onError?.('print.queue', e);
      return false;
    }
  }
}
