// S2/T028: the print queue and receipt commands (spec US4 AC-401–AC-405, FR-030–FR-034;
// data-model.md print_job; research R-204).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { RECEIPT_DISCLAIMER } from '@tindahanpos/domain';
import { describe, expect, it } from 'vitest';
import { cleanOldReceipts, removeOrphanReceipts } from '../src/index.ts';
import type { PrintOutcome, PrinterAdapter, PrintRequest } from '../src/index.ts';
import { salesStore, type SalesStore } from './catalog-fixture.ts';
import { tempDir } from './helpers.ts';
import { attach } from './store-fixture.ts';

/** A printer that answers from a script and records what it was sent. */
function fakePrinter(script: PrintOutcome[] = []) {
  const sent: PrintRequest[] = [];
  let gate: Promise<void> | null = null;
  let release = () => {};
  const adapter: PrinterAdapter = {
    async print(request) {
      sent.push(request);
      if (gate) await gate;
      return script.shift() ?? { state: 'printed' };
    },
  };
  return {
    adapter,
    sent,
    /** Holds the next prints until release() (to look at a job while it is printing). */
    hold() {
      gate = new Promise((r) => {
        release = () => {
          gate = null;
          r();
        };
      });
    },
    release: () => release(),
  };
}

function sell(s: SalesStore, who: 'cashier' | 'cashier2' = 'cashier') {
  const shift = s.ok<{ shift: { shiftId: string } | null }>(s.as(who).r('shift.current')).shift;
  const shiftId =
    shift?.shiftId ?? s.ok<{ shiftId: string }>(s.as(who).w('shift.open', { float: 0 })).shiftId;
  return s.ok<{ saleId: string; saleNo: number; printJobId: string }>(
    s.as(who).w('sale.complete', {
      shiftId,
      lines: [{ productId: s.products.noodles, unit: 'piece', qtyMilli: 2000, unitPrice: 1500 }],
      payments: [{ kind: 'cash', received: 5000 }],
      confirmed: { net: 3000, change: 2000 },
    }),
  );
}

const job = (s: SalesStore, jobId: string) =>
  s.fx.db
    .prepare('SELECT state, attempts, copy, last_error FROM print_job WHERE job_id = ?')
    .get(jobId) as {
    state: string;
    attempts: number;
    copy: string;
    last_error: string | null;
  };

const saleRows = (s: SalesStore) =>
  JSON.stringify([
    s.fx.db.prepare('SELECT * FROM sale').all(),
    s.fx.db.prepare('SELECT * FROM sale_line').all(),
    s.fx.db.prepare('SELECT * FROM sale_payment').all(),
  ]);

describe('printing after the commit (AC-401, FR-030)', () => {
  it('prints the original once the sale is saved, from the saved sale', async () => {
    const printer = fakePrinter();
    const s = salesStore({ printer: () => printer.adapter });
    s.addCatalog();
    const sale = sell(s);
    // The job was saved with the sale, as pending; printing starts after the commit.
    expect(printer.sent).toHaveLength(0);
    await s.fx.runtime.printIdle();
    expect(printer.sent).toHaveLength(1);
    expect(printer.sent[0]).toMatchObject({ jobId: sale.printJobId, copy: 'original', width: 48 });
    const text = printer.sent[0]!.lines.join('\n');
    expect(text).toContain('Sale 000001');
    expect(text.replace(/\s+/g, ' ')).toContain(RECEIPT_DISCLAIMER);
    expect(job(s, sale.printJobId)).toMatchObject({ state: 'printed', attempts: 1 });
  });

  it('a refused print keeps the sale; a retry prints the original (AC-402)', async () => {
    const printer = fakePrinter([{ state: 'failed', error: 'OFFLINE' }]);
    const s = salesStore({ printer: () => printer.adapter });
    s.addCatalog();
    const sale = sell(s);
    await s.fx.runtime.printIdle();
    const before = saleRows(s);
    expect(job(s, sale.printJobId)).toMatchObject({ state: 'failed', last_error: 'OFFLINE' });
    expect(s.fx.lastAudit()).toMatchObject({ event: 'print.failed', result: 'failed' });
    expect(JSON.parse(s.fx.lastAudit()!.detail_json)).toEqual({
      saleNo: 1,
      jobId: sale.printJobId,
      copy: 'original',
      error: 'OFFLINE',
    });
    expect(s.as('cashier').w('print.retry', { jobId: sale.printJobId })).toMatchObject({
      status: 'ok',
    });
    await s.fx.runtime.printIdle();
    expect(job(s, sale.printJobId)).toMatchObject({
      state: 'printed',
      attempts: 2,
      copy: 'original',
    });
    expect(printer.sent.map((r) => r.copy)).toEqual(['original', 'original']);
    expect(saleRows(s)).toBe(before);
  });

  it('refuses a retry of a job that is printing or printed (FR-030, FR-031)', async () => {
    const printer = fakePrinter();
    const s = salesStore({ printer: () => printer.adapter });
    s.addCatalog();
    printer.hold();
    const sale = sell(s);
    await new Promise((r) => setTimeout(r, 20));
    expect(job(s, sale.printJobId).state).toBe('printing');
    expect(s.as('cashier').w('print.retry', { jobId: sale.printJobId })).toMatchObject({
      error: { code: 'PRINT_NOT_RETRYABLE', details: { state: 'printing' } },
    });
    printer.release();
    await s.fx.runtime.printIdle();
    expect(s.as('cashier').w('print.retry', { jobId: sale.printJobId })).toMatchObject({
      error: { code: 'PRINT_NOT_RETRYABLE', details: { state: 'printed' } },
    });
    expect(printer.sent).toHaveLength(1);
  });

  it('an unclear outcome is unknown and never printed again on its own (AC-403)', async () => {
    const printer = fakePrinter([{ state: 'unknown', error: 'TIMEOUT' }]);
    const s = salesStore({ printer: () => printer.adapter });
    s.addCatalog();
    const sale = sell(s);
    await s.fx.runtime.printIdle();
    expect(job(s, sale.printJobId).state).toBe('unknown');
    expect(s.fx.lastAudit()).toMatchObject({ event: 'print.unknown' });
    expect(s.as('cashier').w('print.retry', { jobId: sale.printJobId })).toMatchObject({
      error: { code: 'PRINT_NOT_RETRYABLE', details: { state: 'unknown' } },
    });
    s.fx.runtime.printWake();
    await s.fx.runtime.printIdle();
    expect(printer.sent).toHaveLength(1);
  });

  it('a job left printing by a stop becomes unknown at start and is not printed again', async () => {
    const printer = fakePrinter();
    const s = salesStore({ printer: () => printer.adapter });
    s.addCatalog();
    printer.hold();
    const sale = sell(s);
    await new Promise((r) => setTimeout(r, 20));
    expect(job(s, sale.printJobId).state).toBe('printing');
    s.fx.crash();
    const again = fakePrinter();
    const fx2 = attach({
      root: s.fx.root,
      storeId: s.fx.storeId,
      clock: s.fx.clock,
      printer: () => again.adapter,
    });
    await fx2.runtime.printIdle();
    const row = fx2.db.prepare('SELECT state FROM print_job').get() as { state: string };
    expect(row.state).toBe('unknown');
    expect(again.sent).toHaveLength(0);
    expect(fx2.lastAudit()).toMatchObject({ event: 'print.unknown' });
    printer.release();
  });
});

describe('reprint (AC-404, FR-034)', () => {
  it('makes one REPRINT job per opId from the saved sale, audited, following an unknown job', async () => {
    const printer = fakePrinter([{ state: 'unknown', error: 'TIMEOUT' }]);
    const s = salesStore({ printer: () => printer.adapter });
    s.addCatalog();
    const sale = sell(s);
    await s.fx.runtime.printIdle();
    // The catalog and header change afterwards; the reprint shows what was saved.
    s.ok(
      s.as('owner').w('product.update', { productId: s.products.noodles, name: 'Renamed noodles' }),
    );
    s.ok(
      s
        .as('owner')
        .w('settings.update', { business: { name: 'Renamed Store', address: 'Elsewhere' } }),
    );
    s.fx.clock.advance(60_000);
    const opId = '01937a00-0000-7000-8000-00000000e001';
    const first = s.as('cashier').op(opId, 'receipt.reprint', { saleId: sale.saleId });
    expect(s.as('cashier').op(opId, 'receipt.reprint', { saleId: sale.saleId })).toEqual(first);
    const { jobId } = first.result as { jobId: string };
    expect(s.count('print_job')).toBe(2);
    expect(
      s.fx.db.prepare('SELECT copy, follows_job_id FROM print_job WHERE job_id = ?').get(jobId),
    ).toEqual({ copy: 'reprint', follows_job_id: sale.printJobId });
    expect(s.fx.audit().filter((a) => a.event === 'receipt.reprinted')).toHaveLength(1);
    await s.fx.runtime.printIdle();
    const text = printer.sent.at(-1)!.lines.join('\n');
    expect(printer.sent.at(-1)).toMatchObject({ copy: 'reprint' });
    expect(text).toContain('REPRINT 2026-12-10 09:01');
    expect(text).toContain('Fixture Store');
    expect(text).toContain('Test Pancit Noodles');
    expect(text).not.toContain('Renamed');
  });

  it('a cashier reprints only their own sales; a manager reprints any', async () => {
    const s = salesStore({ printer: () => fakePrinter().adapter });
    s.addCatalog();
    const sale = sell(s);
    await s.fx.runtime.printIdle();
    expect(s.as('cashier2').w('receipt.reprint', { saleId: sale.saleId })).toMatchObject({
      error: { code: 'PERMISSION_DENIED' },
    });
    expect(s.as('manager').w('receipt.reprint', { saleId: sale.saleId })).toMatchObject({
      status: 'ok',
    });
    await s.fx.runtime.printIdle();
  });
});

describe('receipt.preview, print.jobs and the preview printer (AC-405, FR-032)', () => {
  it('previews at the set width and lists jobs with problems first', async () => {
    const printer = fakePrinter([{ state: 'failed', error: 'OFFLINE' }]);
    const s = salesStore({ printer: () => printer.adapter });
    s.addCatalog();
    const a = sell(s);
    await s.fx.runtime.printIdle();
    const b = sell(s);
    await s.fx.runtime.printIdle();
    s.ok(s.as('owner').w('sales.updateSettings', { paperWidth: 32 }));
    const preview = s.ok<{ lines: string[] }>(
      s.as('cashier').r('receipt.preview', { saleId: a.saleId, copy: 'original' }),
    );
    for (const l of preview.lines) expect(l.length).toBeLessThanOrEqual(32);
    const jobs = s.ok<Array<{ saleNo: number; state: string }>>(s.as('cashier').r('print.jobs'));
    expect(jobs.map((j) => [j.saleNo, j.state])).toEqual([
      [1, 'failed'],
      [2, 'printed'],
    ]);
    expect(s.ok<unknown[]>(s.as('cashier2').r('print.jobs'))).toEqual([]);
    expect(b.saleNo).toBe(2);
  });

  it('the preview printer writes the receipt text under the data folder', async () => {
    const s = salesStore();
    s.addCatalog();
    const sale = sell(s);
    await s.fx.runtime.printIdle();
    expect(job(s, sale.printJobId).state).toBe('printed');
    const dir = path.join(s.fx.root, 'receipts', s.fx.storeId, '2026-12-10');
    expect(existsSync(dir)).toBe(true);
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^000001-original-/);
    expect(readFileSync(path.join(dir, files[0]!), 'utf8')).toContain('Sale 000001');
  });
});

describe('a store error while claiming a job (review S2-P1)', () => {
  it('does not spin: the queue backs off and the service keeps answering', async () => {
    const printer = fakePrinter();
    const s = salesStore({ printer: () => printer.adapter });
    s.addCatalog();
    // Every claim fails as a disk error would, up to 1,000 times (so a spinning queue ends).
    let claims = 0;
    s.fx.db.function('claim_guard', () => {
      claims++;
      if (claims <= 1000) throw new Error('disk I/O error');
      return 0;
    });
    s.fx.db.exec(`CREATE TEMP TRIGGER claim_guard BEFORE UPDATE OF state ON print_job
      WHEN NEW.state = 'printing' BEGIN SELECT claim_guard(); END`);
    const sale = sell(s);
    // A timer gets its turn: the queue yields instead of looping on the same job.
    await new Promise((r) => setTimeout(r, 20));
    expect(claims).toBeLessThan(5);
    expect(job(s, sale.printJobId).state).toBe('pending');
    expect(s.ok(s.as('cashier').r('shift.current'))).toBeTruthy();
    // When the store recovers, the job prints on the next wake.
    s.fx.db.exec('DROP TRIGGER claim_guard');
    s.fx.runtime.printWake();
    await s.fx.runtime.printIdle();
    expect(job(s, sale.printJobId).state).toBe('printed');
  });
});

describe('preview receipts are kept 30 days at most (FR-032, review S2-R1)', () => {
  it('removes receipt folders of stores that no longer exist', () => {
    const root = tempDir();
    for (const d of [
      'stores/a',
      'training/b',
      'receipts/a/2026-12-10',
      'receipts/b',
      'receipts/c/2026-12-10',
    ])
      mkdirSync(path.join(root, d), { recursive: true });
    writeFileSync(path.join(root, 'receipts/c/2026-12-10/000001-original-x.txt'), 'x');
    removeOrphanReceipts(root);
    expect(readdirSync(path.join(root, 'receipts')).sort()).toEqual(['a', 'b']);
  });

  it('a till left running cleans old days on its periodic tick', () => {
    const s = salesStore({ startUtc: '2026-12-10T02:00:00Z' });
    const dir = path.join(s.fx.root, 'receipts', s.fx.storeId);
    mkdirSync(path.join(dir, '2026-10-01'), { recursive: true });
    mkdirSync(path.join(dir, '2026-12-09'), { recursive: true });
    s.fx.clock.advance(7 * 3_600_000);
    s.fx.runtime.tick();
    expect(readdirSync(dir).sort()).toEqual(['2026-12-09']);
    expect(cleanOldReceipts).toBeTypeOf('function');
  });
});
