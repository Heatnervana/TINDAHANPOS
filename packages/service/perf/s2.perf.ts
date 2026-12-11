// S2/T044 (SC-002, SC-003): with 5,000 synthetic products, time a barcode lookup, a name search and
// sale.complete inside the service (a real SQLite file; no window, no IPC, no printing). Dev PC only:
// the spec's gate is the minimum PC (ENV-B), still open.
import { describe, expect, it } from 'vitest';
import { salesStore } from '../test/catalog-fixture.ts';

const N = 5000;
const RUNS = 300;

function p95(ms: number[]) {
  const s = [...ms].sort((a, b) => a - b);
  return s[Math.ceil(s.length * 0.95) - 1]!;
}
function time(fn: () => void) {
  const t = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - t) / 1e6;
}

describe('S2 timings on the dev PC (T044)', () => {
  it(`lookup and sale.complete with ${N} products`, () => {
    const s = salesStore();
    const owner = s.as('owner');
    const ids: string[] = [];
    const t0 = Date.now();
    for (let i = 0; i < N; i++) {
      const code = `490${String(i).padStart(10, '0')}`;
      ids.push(
        s.ok<{ productId: string }>(
          owner.w('product.create', {
            name: `Synthetic Item ${i} ${['Soap', 'Noodles', 'Candy', 'Soda', 'Bread'][i % 5]}`,
            sellType: 'piece',
            price: 100 + (i % 900) * 10,
            taxClass: 'taxable',
            scpwdEligible: true,
            barcodes: [code],
            openingStockMilli: 1_000_000,
          }),
        ).productId,
      );
    }
    const createSeconds = (Date.now() - t0) / 1000;
    const cashier = s.as('cashier');
    const { shiftId } = s.ok<{ shiftId: string }>(cashier.w('shift.open', { float: 0 }));

    const byCode: number[] = [];
    const byName: number[] = [];
    const sales: number[] = [];
    for (let k = 0; k < RUNS; k++) {
      const i = (k * 7919) % N;
      const code = `490${String(i).padStart(10, '0')}`;
      byCode.push(time(() => s.ok(cashier.r('product.lookup', { query: code }))));
      byName.push(time(() => s.ok(cashier.r('product.lookup', { query: `Item ${i} ` }))));
      const lines = [0, 1, 2].map((d) => {
        const j = (i + d * 13) % N;
        return {
          productId: ids[j]!,
          unit: 'piece',
          qtyMilli: 1000,
          unitPrice: 100 + (j % 900) * 10,
        };
      });
      const net = lines.reduce((a, l) => a + l.unitPrice, 0);
      sales.push(
        time(() =>
          s.ok(
            cashier.w('sale.complete', {
              shiftId,
              lines,
              payments: [{ kind: 'cash', received: net }],
              confirmed: { net, change: 0 },
            }),
          ),
        ),
      );
    }
    const report = {
      products: N,
      createSeconds,
      lookupBarcodeP95Ms: p95(byCode),
      lookupNameP95Ms: p95(byName),
      saleCompleteP95Ms: p95(sales),
      saleCompleteMaxMs: Math.max(...sales),
      runs: RUNS,
    };
    console.warn(JSON.stringify(report)); // the numbers for evidence/polish.md
    expect(s.count('sale')).toBe(RUNS);
  });
});
