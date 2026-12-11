// S2/T039: the day summary (spec US6 FR-050, AC-601–AC-605).
import { describe, expect, it } from 'vitest';
import { salesStore, type SalesStore } from './catalog-fixture.ts';

type Summary = {
  businessDate: string;
  training: boolean;
  vatStore: boolean;
  count: number;
  gross: number;
  vatRemoved: number;
  discount: number;
  net: number;
  cashReceived: number;
  change: number;
  netCash: number;
  gcash: number;
  maya: number;
  vatIncluded: number;
  vatExemptSales: number;
  shifts: Array<{
    userName: string;
    float: number;
    netCash: number;
    expected: number | null;
    counted: number | null;
    variance: number | null;
    continuesPastMidnight: boolean;
  }>;
};

function cashSale(s: SalesStore, shiftId: string, pieces: number, received: number) {
  const net = pieces * 1500;
  return s.ok<{ saleId: string }>(
    s.as('cashier').w('sale.complete', {
      shiftId,
      lines: [
        { productId: s.products.noodles, unit: 'piece', qtyMilli: pieces * 1000, unitPrice: 1500 },
      ],
      payments: [{ kind: 'cash', received }],
      confirmed: { net, change: received - net },
    }),
  );
}

describe('day.summary (FR-050)', () => {
  it('sums the stored sales of the day; the identities hold (AC-601)', () => {
    const s = salesStore();
    s.addCatalog();
    const { shiftId } = s.ok<{ shiftId: string }>(
      s.as('cashier').w('shift.open', { float: 50000 }),
    );
    cashSale(s, shiftId, 2, 5000); // 30.00, change 20.00
    s.ok(
      s.as('cashier').w('sale.complete', {
        shiftId,
        lines: [{ productId: s.products.noodles, unit: 'piece', qtyMilli: 4000, unitPrice: 1500 }],
        payments: [
          { kind: 'gcash', amount: 4000, reference: 'GC123456' },
          { kind: 'cash', received: 2000 },
        ],
        confirmed: { net: 6000, change: 0 },
      }),
    );
    s.ok(
      s.as('cashier').w('sale.complete', {
        shiftId,
        lines: [{ productId: s.products.noodles, unit: 'piece', qtyMilli: 1000, unitPrice: 1500 }],
        payments: [{ kind: 'maya', amount: 1200, reference: 'MY123456' }],
        discount: { kind: 'senior', idNumber: 'SC-1', name: 'Test Senior' },
        confirmed: { net: 1200, change: 0 },
      }),
    );
    const d = s.ok<Summary>(s.as('manager').r('day.summary', { businessDate: '2026-12-10' }));
    expect(d).toMatchObject({
      businessDate: '2026-12-10',
      training: false,
      vatStore: false,
      count: 3,
      gross: 3000 + 6000 + 1500,
      vatRemoved: 0,
      discount: 300,
      net: 3000 + 6000 + 1200,
      cashReceived: 5000 + 2000,
      change: 2000,
      netCash: 3000 + 2000,
      gcash: 4000,
      maya: 1200,
    });
    expect(d.gross - d.vatRemoved - d.discount).toBe(d.net);
    expect(d.netCash + d.gcash + d.maya).toBe(d.net);
    expect(d.shifts).toEqual([
      expect.objectContaining({
        userName: 'Cris Cashier',
        float: 50000,
        netCash: 5000,
        expected: null,
        continuesPastMidnight: false,
      }),
    ]);
    // Another day is empty.
    expect(
      s.ok<Summary>(s.as('owner').r('day.summary', { businessDate: '2026-12-09' })),
    ).toMatchObject({
      count: 0,
      net: 0,
      shifts: [],
    });
  });

  it('splits sales at Manila midnight; the shift stays on its opening date (AC-602, AC-605)', () => {
    // 23:56 Manila on 2026-12-10 (inside the 5-minute idle lock for the whole test).
    const s = salesStore({ startUtc: '2026-12-10T15:56:00.000Z' });
    s.addCatalog();
    const { shiftId } = s.ok<{ shiftId: string }>(
      s.as('cashier').w('shift.open', { float: 50000 }),
    );
    s.fx.clock.advance(2 * 60_000); // 23:58:00 on D
    cashSale(s, shiftId, 2, 3000); // 30.00 on D
    s.fx.clock.advance(60_000 + 59_000); // 23:59:59 on D
    cashSale(s, shiftId, 4, 6000); // 60.00 on D
    s.fx.clock.advance(1_000); // 00:00:00 on D+1
    cashSale(s, shiftId, 2, 3000); // 30.00 on D+1
    s.ok(
      s.as('cashier').w('shift.close', {
        shiftId,
        counted: 50000 + 3000 + 6000 + 3000,
      }),
    );
    const d = s.ok<Summary>(s.as('manager').r('day.summary', { businessDate: '2026-12-10' }));
    const d1 = s.ok<Summary>(s.as('manager').r('day.summary', { businessDate: '2026-12-11' }));
    expect([d.count, d.netCash, d1.count, d1.netCash]).toEqual([2, 9000, 1, 3000]);
    expect(d.shifts).toEqual([
      expect.objectContaining({
        netCash: 12000,
        expected: 62000,
        counted: 62000,
        variance: 0,
        continuesPastMidnight: true,
      }),
    ]);
    expect(d1.shifts).toEqual([]);
  });

  it('marks a shift that ran past midnight even when all its sales were after it (owner decision 2026-12-11)', () => {
    // Opened 23:56 Manila on D; no sale before midnight.
    const s = salesStore({ startUtc: '2026-12-10T15:56:00.000Z' });
    s.addCatalog();
    const { shiftId } = s.ok<{ shiftId: string }>(
      s.as('cashier').w('shift.open', { float: 50000 }),
    );
    s.fx.clock.advance(4 * 60_000); // 00:00 on D+1
    const day = () =>
      s.ok<Summary>(s.as('manager').r('day.summary', { businessDate: '2026-12-10' })).shifts[0]!;
    // Still open after midnight, no sales: marked.
    expect(day().continuesPastMidnight).toBe(true);
    cashSale(s, shiftId, 2, 3000); // 30.00 on D+1 only
    s.ok(s.as('cashier').w('shift.close', { shiftId, counted: 53000 }));
    expect(day()).toMatchObject({ netCash: 3000, continuesPastMidnight: true });
  });

  it('does not mark a shift opened and closed on the same day', () => {
    const s = salesStore({ startUtc: '2026-12-10T02:00:00.000Z' });
    s.addCatalog();
    const { shiftId } = s.ok<{ shiftId: string }>(s.as('cashier').w('shift.open', { float: 0 }));
    cashSale(s, shiftId, 1, 1500);
    s.ok(s.as('cashier').w('shift.close', { shiftId, counted: 1500 }));
    const d = s.ok<Summary>(s.as('manager').r('day.summary', { businessDate: '2026-12-10' }));
    expect(d.shifts[0]!.continuesPastMidnight).toBe(false);
  });

  it('is refused and audited for a cashier (AC-603)', () => {
    const s = salesStore();
    expect(s.as('cashier').r('day.summary', { businessDate: '2026-12-10' })).toMatchObject({
      error: { code: 'PERMISSION_DENIED' },
    });
    expect(s.fx.lastAudit()).toMatchObject({ event: 'permission.denied', result: 'denied' });
  });

  it('shows the VAT figures when the day has VAT sales, even after a switch to non-VAT (AC-601)', () => {
    const s = salesStore();
    s.addCatalog();
    s.ok(s.as('owner').w('sales.updateSettings', { taxStatus: 'vat' }));
    const { shiftId } = s.ok<{ shiftId: string }>(s.as('cashier').w('shift.open', { float: 0 }));
    s.ok(
      s.as('cashier').w('sale.complete', {
        shiftId,
        lines: [{ productId: s.products.soap, unit: 'piece', qtyMilli: 1000, unitPrice: 11200 }],
        payments: [{ kind: 'cash', received: 8000 }],
        discount: { kind: 'senior', idNumber: 'SC-123456', name: 'Test Senior' },
        confirmed: { net: 8000, change: 0 },
      }),
    );
    s.ok(s.as('owner').w('sales.updateSettings', { taxStatus: 'non_vat' }));
    const day = s.ok<Summary>(s.as('manager').r('day.summary', { businessDate: '2026-12-10' }));
    // Shown figures must add up: gross − VAT removed − discounts = net.
    expect(day).toMatchObject({
      vatStore: true,
      gross: 11200,
      vatRemoved: 1200,
      discount: 2000,
      net: 8000,
    });
  });
});
