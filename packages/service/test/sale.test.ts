// S2/T020: sale completion (spec US3 AC-301–AC-317, FR-020–FR-029; data-model.md sale, sale_line,
// sale_payment, sale_discount, stock_movement, sale_series, print_job, till_result).
import { describe, expect, it } from 'vitest';
import { PRODUCTS, salesStore, type SalesStore } from './catalog-fixture.ts';

type Line = {
  productId: string;
  unit: 'piece' | 'pack' | 'kg';
  qtyMilli: number;
  unitPrice: number;
};
type Completed = {
  saleId: string;
  saleNo: number;
  net: number;
  change: number;
  printJobId: string;
};

function open(s: SalesStore, who: 'cashier' | 'owner' = 'cashier', float = 100000) {
  return s.ok<{ shiftId: string }>(s.as(who).w('shift.open', { float })).shiftId;
}

/** Noodles × 3, 3 cigarette pieces and 0.750 kg rice: 45.00 + 30.00 + 39.00 = 114.00. */
function basket(s: SalesStore): Line[] {
  return [
    { productId: s.products.noodles, unit: 'piece', qtyMilli: 3000, unitPrice: 1500 },
    { productId: s.products.cigarettes, unit: 'piece', qtyMilli: 3000, unitPrice: 1000 },
    { productId: s.products.rice, unit: 'kg', qtyMilli: 750, unitPrice: 5200 },
  ];
}

function sale(shiftId: string, lines: Line[], net: number, received: number, extra: object = {}) {
  return {
    shiftId,
    lines,
    payments: [{ kind: 'cash', received }],
    confirmed: { net, change: received - net },
    ...extra,
  };
}

const stock = (s: SalesStore, productId: string) =>
  (
    s.fx.db
      .prepare('SELECT sum(qty_milli) AS n FROM stock_movement WHERE product_id = ?')
      .get(productId) as { n: number }
  ).n;

const nextNo = (s: SalesStore) =>
  (s.fx.db.prepare('SELECT next_no FROM sale_series').get() as { next_no: number }).next_no;

describe('sale.complete saves everything in one transaction (AC-301–AC-308, FR-024)', () => {
  it('records the sale, lines, payment, stock, print job, result marker and audit', () => {
    const s = salesStore();
    s.addCatalog();
    const shiftId = open(s);
    const res = s.ok<Completed>(
      s.as('cashier').w('sale.complete', sale(shiftId, basket(s), 11400, 20000)),
    );
    expect(res).toMatchObject({ saleNo: 1, net: 11400, change: 8600 });
    const row = s.fx.db.prepare('SELECT * FROM sale').get() as Record<string, unknown>;
    expect(row).toMatchObject({
      sale_no: 1,
      shift_id: shiftId,
      user_id: s.ids.cashier,
      business_date: '2026-12-10',
      currency: 'PHP',
      gross: 11400,
      vat_removed: 0,
      discount: 0,
      net: 11400,
      cash_received: 20000,
      change_given: 8600,
      ewallet_total: 0,
      op_id: expect.any(String),
    });
    expect(JSON.parse(row['header_json'] as string)).toMatchObject({
      businessName: 'Fixture Store',
      address: 'Synthetic address',
      registerName: 'Counter 1',
      cashierName: 'Cris Cashier',
      kind: 'real',
    });
    expect(JSON.parse(row['settings_json'] as string)).toEqual({
      taxStatus: 'non_vat',
      vatRate: 1200,
      scpwdRate: 2000,
      scpwdVatRemoval: true,
    });
    expect(
      s.fx.db
        .prepare('SELECT line_no, unit, qty_milli, gross, net FROM sale_line ORDER BY line_no')
        .all(),
    ).toEqual([
      { line_no: 1, unit: 'piece', qty_milli: 3000, gross: 4500, net: 4500 },
      { line_no: 2, unit: 'piece', qty_milli: 3000, gross: 3000, net: 3000 },
      { line_no: 3, unit: 'kg', qty_milli: 750, gross: 3900, net: 3900 },
    ]);
    expect(stock(s, s.products.noodles)).toBe(21_000);
    expect(stock(s, s.products.cigarettes)).toBe(97_000);
    expect(stock(s, s.products.rice)).toBe(24_250);
    expect(s.fx.db.prepare('SELECT kind, amount, change_given FROM sale_payment').all()).toEqual([
      { kind: 'cash', amount: 20000, change_given: 8600 },
    ]);
    expect(s.fx.db.prepare('SELECT job_id, copy, state FROM print_job').get()).toEqual({
      job_id: res.printJobId,
      copy: 'original',
      state: 'pending',
    });
    expect(s.fx.db.prepare('SELECT user_id, acked_utc FROM till_result').get()).toEqual({
      user_id: s.ids.cashier,
      acked_utc: null,
    });
    const a = s.fx.lastAudit()!;
    expect(a).toMatchObject({
      event: 'sale.completed',
      result: 'ok',
      actor_user_id: s.ids.cashier,
    });
    expect(JSON.parse(a.detail_json)).toMatchObject({ saleId: res.saleId, saleNo: 1, net: 11400 });
    expect(nextNo(s)).toBe(2);
  });

  it('removes pieces for a pack line and merges identical lines (FR-002, FR-021)', () => {
    const s = salesStore();
    s.addCatalog();
    const shiftId = open(s);
    const one = {
      productId: s.products.noodles,
      unit: 'piece',
      qtyMilli: 1000,
      unitPrice: 1500,
    } as const;
    const pack = {
      productId: s.products.cigarettes,
      unit: 'pack',
      qtyMilli: 1000,
      unitPrice: 18000,
    } as const;
    s.ok(s.as('cashier').w('sale.complete', sale(shiftId, [one, pack, one], 21000, 21000)));
    expect(s.count('sale_line')).toBe(2);
    expect(s.fx.db.prepare('SELECT qty_milli FROM sale_line WHERE line_no = 1').get()).toEqual({
      qty_milli: 2000,
    });
    expect(stock(s, s.products.cigarettes)).toBe(80_000);
  });

  it('allows negative stock (FR-026)', () => {
    const s = salesStore();
    s.addCatalog();
    const shiftId = open(s);
    const soap = {
      productId: s.products.soap,
      unit: 'piece',
      qtyMilli: 2000,
      unitPrice: 11200,
    } as const;
    s.ok(s.as('cashier').w('sale.complete', sale(shiftId, [soap], 22400, 22400)));
    expect(stock(s, s.products.soap)).toBe(-2000);
  });

  it('AC-317: GCash ₱100.00 and cash ₱500.00 on ₱380.00', () => {
    const s = salesStore();
    s.addCatalog();
    const { productId } = s.ok<{ productId: string }>(
      s
        .as('owner')
        .w('product.create', { ...PRODUCTS.soap, name: 'Test Sack', price: 38000, barcodes: [] }),
    );
    const shiftId = open(s, 'cashier', 0);
    const lines = [{ productId, unit: 'piece', qtyMilli: 1000, unitPrice: 38000 } as const];
    s.ok(
      s.as('cashier').w('sale.complete', {
        shiftId,
        lines,
        payments: [
          { kind: 'cash', received: 50000 },
          { kind: 'gcash', amount: 10000, reference: '1234567890' },
        ],
        confirmed: { net: 38000, change: 22000 },
      }),
    );
    expect(
      s.fx.db.prepare('SELECT cash_received, change_given, ewallet_total, net FROM sale').get(),
    ).toEqual({ cash_received: 50000, change_given: 22000, ewallet_total: 10000, net: 38000 });
    expect(
      s.fx.db.prepare('SELECT kind, amount, reference FROM sale_payment ORDER BY kind').all(),
    ).toEqual([
      { kind: 'cash', amount: 50000, reference: null },
      { kind: 'gcash', amount: 10000, reference: '1234567890' },
    ]);
    // Net cash in the shift is 280.00 (AC-317).
    expect(s.as('cashier').w('shift.close', { shiftId, counted: 28000 })).toMatchObject({
      result: { netCash: 28000, expected: 28000, variance: 0 },
    });
  });
});

describe('retries and refusals (AC-309–AC-314, FR-023, FR-023a)', () => {
  it('a same-opId retry returns the first result and records nothing twice (AC-309)', () => {
    const s = salesStore();
    s.addCatalog();
    const shiftId = open(s);
    const opId = '01937a00-0000-7000-8000-00000000d001';
    const payload = sale(shiftId, basket(s), 11400, 20000);
    const first = s.as('cashier').op(opId, 'sale.complete', payload);
    const counts = [
      'sale',
      'sale_line',
      'sale_payment',
      'stock_movement',
      'print_job',
      'till_result',
      'audit_entry',
    ].map((t) => s.count(t));
    expect(s.as('cashier').op(opId, 'sale.complete', payload)).toEqual(first);
    expect(
      [
        'sale',
        'sale_line',
        'sale_payment',
        'stock_movement',
        'print_job',
        'till_result',
        'audit_entry',
      ].map((t) => s.count(t)),
    ).toEqual(counts);
    expect(nextNo(s)).toBe(2);
  });

  it('each refusal saves nothing and keeps the series gap-free', () => {
    const s = salesStore();
    s.addCatalog();
    const lines = basket(s);
    const good = (shiftId: string) => sale(shiftId, lines, 11400, 20000);
    // No open shift (AC-205).
    const noShift = s
      .as('cashier')
      .w('sale.complete', good('01937a00-0000-7000-8000-00000000ffff'));
    expect(noShift).toMatchObject({ error: { code: 'NO_OPEN_SHIFT' } });
    const shiftId = open(s);
    // Someone else's shift (AC-207), audited.
    expect(s.as('cashier2').w('sale.complete', good(shiftId))).toMatchObject({
      error: { code: 'SHIFT_NOT_YOURS', details: { name: 'Cris Cashier' } },
    });
    expect(s.fx.lastAudit()).toMatchObject({
      event: 'permission.denied',
      actor_user_id: s.ids.cashier2,
    });
    // Short payment, wrong confirmed total, fractional piece, wrong unit.
    expect(
      s.as('cashier').w('sale.complete', {
        ...sale(shiftId, lines, 11400, 11399),
        confirmed: { net: 11400, change: 0 },
      }),
    ).toMatchObject({ error: { code: 'PAYMENT_SHORT' } });
    expect(s.as('cashier').w('sale.complete', sale(shiftId, lines, 11300, 20000))).toMatchObject({
      error: { code: 'TOTAL_CHANGED', details: { net: 11400 } },
    });
    expect(
      s.as('cashier').w('sale.complete', {
        ...sale(shiftId, lines, 11400, 20000),
        confirmed: { net: 11400, change: 8500 },
      }),
    ).toMatchObject({ error: { code: 'TOTAL_CHANGED' } });
    expect(
      s
        .as('cashier')
        .w('sale.complete', sale(shiftId, [{ ...lines[0]!, qtyMilli: 1500 }], 2250, 2250)),
    ).toMatchObject({ error: { code: 'VALIDATION' } });
    expect(
      s.as('cashier').w('sale.complete', sale(shiftId, [{ ...lines[0]!, unit: 'kg' }], 4500, 4500)),
    ).toMatchObject({ error: { code: 'VALIDATION' } });
    // A price changed (AC-311) and a product turned off.
    s.ok(s.as('owner').w('product.update', { productId: s.products.noodles, price: 1600 }));
    expect(s.as('cashier').w('sale.complete', good(shiftId))).toMatchObject({
      error: { code: 'PRICE_CHANGED', details: { lines: [{ index: 0, unitPrice: 1600 }] } },
    });
    s.ok(s.as('owner').w('product.update', { productId: s.products.rice, active: false }));
    expect(
      s.as('cashier').w('sale.complete', sale(shiftId, [lines[2]!], 3900, 3900)),
    ).toMatchObject({ error: { code: 'PRODUCT_INACTIVE', details: { lines: [2 - 2] } } });
    for (const t of ['sale', 'sale_line', 'sale_payment', 'print_job', 'till_result'])
      expect(s.count(t), t).toBe(0);
    expect(s.count('stock_movement')).toBe(3); // the openings only
    expect(nextNo(s)).toBe(1);
    // The same cart with the new price and a new opId completes once (FR-023a).
    const fixed = [{ ...lines[0]!, unitPrice: 1600 }, lines[1]!];
    expect(s.as('cashier').w('sale.complete', sale(shiftId, fixed, 7800, 10000))).toMatchObject({
      status: 'ok',
      result: { saleNo: 1 },
    });
  });

  it('refuses a stale shift (SHIFT_CHANGED) and a sale after the close (FR-011)', () => {
    const s = salesStore();
    s.addCatalog();
    const first = open(s);
    s.ok(s.as('cashier').w('shift.close', { shiftId: first, counted: 100000 }));
    expect(s.as('cashier').w('sale.complete', sale(first, basket(s), 11400, 20000))).toMatchObject({
      error: { code: 'NO_OPEN_SHIFT' },
    });
    open(s);
    expect(s.as('cashier').w('sale.complete', sale(first, basket(s), 11400, 20000))).toMatchObject({
      error: { code: 'SHIFT_CHANGED' },
    });
    expect(s.count('sale')).toBe(0);
  });

  it('numbers sales 1, 2, 3 with refusals between them', () => {
    const s = salesStore();
    s.addCatalog();
    const shiftId = open(s);
    const nos: number[] = [];
    for (let i = 0; i < 3; i++) {
      s.as('cashier').w('sale.complete', {
        ...sale(shiftId, basket(s), 11400, 100),
        confirmed: { net: 11400, change: 0 },
      });
      nos.push(
        s.ok<Completed>(s.as('cashier').w('sale.complete', sale(shiftId, basket(s), 11400, 11400)))
          .saleNo,
      );
    }
    expect(nos).toEqual([1, 2, 3]);
  });
});

describe('results, privacy and access (FR-029, FR-042, US4 reads)', () => {
  it('keeps the senior/PWD ID and name out of the stored result and the audit', () => {
    const s = salesStore();
    s.addCatalog();
    const shiftId = open(s);
    const lines = [
      { productId: s.products.noodles, unit: 'piece', qtyMilli: 1000, unitPrice: 1500 } as const,
    ];
    const res = s.ok<Completed>(
      s.as('cashier').w(
        'sale.complete',
        sale(shiftId, lines, 1200, 1200, {
          discount: { kind: 'senior', idNumber: 'SC-55501', name: 'Test Senior Person' },
        }),
      ),
    );
    expect(res.net).toBe(1200);
    const stored = JSON.stringify([
      s.fx.db.prepare('SELECT * FROM operation_result').all(),
      s.fx.db.prepare('SELECT * FROM audit_entry').all(),
    ]);
    expect(stored).not.toContain('SC-55501');
    expect(stored).not.toContain('Test Senior Person');
    expect(
      s.fx.db.prepare('SELECT kind, id_number, customer_name FROM sale_discount').get(),
    ).toEqual({
      kind: 'senior',
      id_number: 'SC-55501',
      customer_name: 'Test Senior Person',
    });
    expect(s.as('cashier').r('sale.get', { saleId: res.saleId })).toMatchObject({
      result: {
        scpwd: { kind: 'senior', idNumber: 'SC-55501', name: 'Test Senior Person' },
        discount: 300,
      },
    });
  });

  it('shows an unacknowledged result to its seller, a manager and the owner only (FR-029)', () => {
    const s = salesStore();
    s.addCatalog();
    const shiftId = open(s);
    const res = s.ok<Completed>(
      s.as('cashier').w('sale.complete', sale(shiftId, basket(s), 11400, 20000)),
    );
    for (const who of ['cashier', 'manager', 'owner'] as const)
      expect(s.as(who).r('sale.pendingResult'), who).toMatchObject({
        result: {
          sale: { saleId: res.saleId, saleNo: 1, net: 11400, change: 8600, printState: 'pending' },
        },
      });
    expect(s.as('cashier2').r('sale.pendingResult')).toMatchObject({ result: { sale: null } });
    expect(s.as('cashier2').w('sale.ackResult', { saleId: res.saleId })).toMatchObject({
      error: { code: 'PERMISSION_DENIED' },
    });
    s.ok(s.as('cashier').w('sale.ackResult', { saleId: res.saleId }));
    s.ok(s.as('cashier').w('sale.ackResult', { saleId: res.saleId })); // again: no change
    expect(s.as('cashier').r('sale.pendingResult')).toMatchObject({ result: { sale: null } });
  });

  it('a cashier reads and lists only their own sales; managers and the owner read all', () => {
    const s = salesStore();
    s.addCatalog();
    const shiftId = open(s);
    const res = s.ok<Completed>(
      s.as('cashier').w('sale.complete', sale(shiftId, basket(s), 11400, 20000)),
    );
    expect(s.as('cashier2').r('sale.get', { saleId: res.saleId })).toMatchObject({
      error: { code: 'PERMISSION_DENIED' },
    });
    expect(s.as('manager').r('sale.get', { saleId: res.saleId })).toMatchObject({
      result: { saleNo: 1, userName: 'Cris Cashier', lines: [{}, {}, {}] },
    });
    const list = (who: 'cashier' | 'cashier2' | 'owner') =>
      s.ok<{ sales: unknown[] }>(s.as(who).r('sale.list', { businessDate: '2026-12-10' })).sales;
    expect(list('cashier')).toHaveLength(1);
    expect(list('cashier2')).toHaveLength(0);
    expect(list('owner')).toMatchObject([{ saleNo: 1, net: 11400, userName: 'Cris Cashier' }]);
    expect(
      s.as('owner').r('sale.get', { saleId: '01937a00-0000-7000-8000-00000000ffff' }),
    ).toMatchObject({ error: { code: 'NOT_FOUND' } });
  });

  it('closing the shift counts the cash of its sales (FR-011)', () => {
    const s = salesStore();
    s.addCatalog();
    const shiftId = open(s);
    s.ok(s.as('cashier').w('sale.complete', sale(shiftId, basket(s), 11400, 20000)));
    expect(s.as('cashier').w('shift.close', { shiftId, counted: 111400 })).toMatchObject({
      result: { netCash: 11400, expected: 111400, variance: 0 },
    });
  });
});
