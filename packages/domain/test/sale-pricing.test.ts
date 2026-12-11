// S2/T004: sale pricing (spec FR-003a, FR-021, FR-022, FR-040a–FR-043; ADR-0002).
import { describe, expect, it } from 'vitest';
import {
  expectedUnitPrice,
  mergeLines,
  priceSale,
  seededRandom,
  settlePayments,
  type CartLineInput,
  type PricingProduct,
  type PricingSettings,
} from '../src/index.ts';

const NON_VAT: PricingSettings = {
  taxStatus: 'non_vat',
  vatRate: 1200,
  scpwdRate: 2000,
  scpwdVatRemoval: true,
};
const VAT: PricingSettings = { ...NON_VAT, taxStatus: 'vat' };

function product(id: string, over: Partial<PricingProduct> = {}): PricingProduct {
  return {
    productId: id,
    name: `Item ${id}`,
    sellType: 'piece',
    price: 1000,
    piecesPerPack: null,
    piecePrice: null,
    taxClass: 'taxable',
    scpwdEligible: true,
    ...over,
  };
}

const P = {
  a112: product('a112', { price: 11200 }),
  b56: product('b56', { price: 5600, scpwdEligible: false }),
  c10: product('c10', { price: 1000 }),
  d11214: product('d11214', { price: 11214 }),
  e100: product('e100', { price: 10000 }),
  pack: product('pack', {
    sellType: 'pack',
    price: 18000,
    piecesPerPack: 20,
    piecePrice: 1000,
  }),
  rice: product('rice', { sellType: 'weighed', price: 5200 }),
  exempt: product('exempt', { price: 10000, taxClass: 'exempt' }),
};
const catalog = new Map(Object.values(P).map((p) => [p.productId, p]));

function line(p: PricingProduct, qtyMilli: number, unit?: CartLineInput['unit']): CartLineInput {
  const u = unit ?? (p.sellType === 'weighed' ? 'kg' : p.sellType === 'pack' ? 'pack' : 'piece');
  return { productId: p.productId, unit: u, qtyMilli, unitPrice: expectedUnitPrice(p, u)! };
}

function priced(lines: CartLineInput[], settings: PricingSettings, discount = false) {
  const r = priceSale(lines, catalog, settings, discount);
  if (!r.ok) throw new Error(`refused: ${JSON.stringify(r)}`);
  return r.sale;
}

describe('line amounts and merging (FR-021)', () => {
  it('computes piece, pack, piece-of-pack and weighed lines', () => {
    const s = priced(
      [line(P.c10, 3000), line(P.pack, 1000), line(P.pack, 3000, 'piece'), line(P.rice, 750)],
      NON_VAT,
    );
    expect(s.lines.map((l) => l.gross)).toEqual([3000, 18000, 3000, 3900]);
    expect(s.gross).toBe(27900);
    expect(s.net).toBe(27900);
    expect(s.vatRemoved + s.discount + s.vatIncluded + s.vatExemptSales).toBe(0);
  });

  it('merges identical lines (product, unit, unit price) but never weighed ones', () => {
    const merged = mergeLines([
      line(P.c10, 1000),
      line(P.rice, 500),
      line(P.pack, 1000),
      line(P.c10, 1000),
      line(P.rice, 500),
      line(P.pack, 2000, 'piece'),
    ]);
    expect(merged.map((l) => [l.productId, l.unit, l.qtyMilli])).toEqual([
      ['c10', 'piece', 2000],
      ['rice', 'kg', 500],
      ['pack', 'pack', 1000],
      ['rice', 'kg', 500],
      ['pack', 'piece', 2000],
    ]);
  });

  it('rounds a weighed line half away from zero (AC-304)', () => {
    expect(priced([line(P.rice, 333)], NON_VAT).gross).toBe(1732); // 1731.6
    const odd = product('odd', { sellType: 'weighed', price: 1 });
    const r = priceSale([line(odd, 499)], new Map([['odd', odd]]), NON_VAT, false);
    expect(r).toMatchObject({ ok: false, code: 'VALIDATION', field: 'lines.0.qtyMilli' });
  });

  it('refuses fractional piece and pack quantities, wrong units and out-of-range values', () => {
    const bad: [CartLineInput, string][] = [
      [{ ...line(P.c10, 1000), qtyMilli: 1500 }, 'qtyMilli'],
      [{ ...line(P.pack, 1000), qtyMilli: 2500 }, 'qtyMilli'],
      [{ ...line(P.c10, 1000), unit: 'kg' }, 'unit'],
      [{ ...line(P.rice, 1000), unit: 'piece' }, 'unit'],
      [{ ...line(P.c10, 1000), qtyMilli: 0 }, 'qtyMilli'],
      [{ ...line(P.c10, 1000), qtyMilli: 100_001_000 }, 'qtyMilli'],
      [{ ...line(P.rice, 1000), qtyMilli: 100_000_001 }, 'qtyMilli'],
    ];
    for (const [l, field] of bad) {
      const r = priceSale([l], catalog, NON_VAT, false);
      expect(r, JSON.stringify(l)).toMatchObject({ ok: false, code: 'VALIDATION' });
      if (!r.ok) expect(r.field).toBe(`lines.0.${field}`);
    }
  });

  it('checks each sent line before merging, with the sent index (review S2-M3)', () => {
    // Two half pieces of one product must not pass as one piece.
    const halves = [
      { ...line(P.c10, 1000), qtyMilli: 500 },
      { ...line(P.c10, 1000), qtyMilli: 500 },
    ];
    expect(priceSale(halves, catalog, NON_VAT, false)).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      field: 'lines.0.qtyMilli',
    });
    // The field names the line as sent, not its place after merging.
    const third = [line(P.c10, 1000), line(P.c10, 1000), { ...line(P.a112, 1000), qtyMilli: 1500 }];
    expect(priceSale(third, catalog, NON_VAT, false)).toMatchObject({
      ok: false,
      field: 'lines.2.qtyMilli',
    });
  });

  it('refuses a line over ₱10,000,000.00 and an empty cart', () => {
    const big = product('big', { price: 100_000_000 });
    const r = priceSale([line(big, 11_000)], new Map([['big', big]]), NON_VAT, false);
    expect(r).toMatchObject({ ok: false, code: 'VALIDATION', field: 'lines.0.qtyMilli' });
    expect(priceSale([], catalog, NON_VAT, false)).toMatchObject({ ok: false, field: 'lines' });
  });
});

describe('senior/PWD discount and VAT (FR-040a–FR-043)', () => {
  it('AC-502: non-VAT store, ₱100.00 eligible line', () => {
    const s = priced([line(P.e100, 1000)], NON_VAT, true);
    expect(s.lines[0]).toMatchObject({ gross: 10000, vatRemoved: 0, discount: 2000, net: 8000 });
    expect([s.vatIncluded, s.vatExemptSales]).toEqual([0, 0]);
  });

  it('AC-503: VAT store, ₱112.00 eligible taxable line', () => {
    const s = priced([line(P.a112, 1000)], VAT, true);
    expect(s.lines[0]).toMatchObject({ gross: 11200, vatRemoved: 1200, discount: 2000, net: 8000 });
    expect([s.gross, s.vatRemoved, s.discount, s.net]).toEqual([11200, 1200, 2000, 8000]);
  });

  it('AC-508: two ₱10.00 adds become one line of 2', () => {
    const s = priced([line(P.c10, 1000), line(P.c10, 1000)], VAT, true);
    expect(s.lines).toHaveLength(1);
    expect(s.lines[0]).toMatchObject({
      qtyMilli: 2000,
      gross: 2000,
      vatRemoved: 214,
      discount: 357,
      net: 1429,
    });
  });

  it('AC-509: an eligible and a non-eligible taxable line', () => {
    const s = priced([line(P.a112, 1000), line(P.b56, 1000)], VAT, true);
    expect({
      gross: s.gross,
      vatRemoved: s.vatRemoved,
      discount: s.discount,
      net: s.net,
      vatIncluded: s.vatIncluded,
      vatExemptSales: s.vatExemptSales,
    }).toEqual({
      gross: 16800,
      vatRemoved: 1200,
      discount: 2000,
      net: 13600,
      vatIncluded: 600,
      vatExemptSales: 8000,
    });
    expect(s.lines[1]).toMatchObject({ vatRemoved: 0, discount: 0, scpwdApplied: false });
  });

  it('AC-510: ₱112.14 line', () => {
    const s = priced([line(P.d11214, 1000)], VAT, true);
    expect(s.lines[0]).toMatchObject({ vatRemoved: 1201, discount: 2003, net: 8010 });
  });

  it('VAT removal off or an exempt product: the discount is a percentage of gross', () => {
    const off = priced([line(P.a112, 1000)], { ...VAT, scpwdVatRemoval: false }, true);
    expect(off.lines[0]).toMatchObject({ vatRemoved: 0, discount: 2240, net: 8960 });
    expect(off.vatIncluded).toBe(960); // stays taxable: VAT from its net
    expect(off.vatExemptSales).toBe(0);
    const ex = priced([line(P.exempt, 1000)], VAT, true);
    expect(ex.lines[0]).toMatchObject({ vatRemoved: 0, discount: 2000, net: 8000 });
    expect([ex.vatIncluded, ex.vatExemptSales]).toEqual([0, 8000]);
  });

  it('a VAT store without the discount: VAT included from taxable nets, exempt sales apart', () => {
    const s = priced([line(P.a112, 1000), line(P.exempt, 1000)], VAT);
    expect([s.vatIncluded, s.vatExemptSales]).toEqual([1200, 10000]);
  });

  it('keeps the identities over seeded generated carts', () => {
    const rnd = seededRandom(42);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
    const all = Object.values(P);
    for (let i = 0; i < 2000; i++) {
      const settings: PricingSettings = {
        taxStatus: rnd() < 0.5 ? 'vat' : 'non_vat',
        vatRate: 1 + Math.floor(rnd() * 5000),
        scpwdRate: Math.floor(rnd() * 10001),
        scpwdVatRemoval: rnd() < 0.5,
      };
      const lines = Array.from({ length: 1 + Math.floor(rnd() * 6) }, () => {
        const p = pick(all);
        const unit = p.sellType === 'pack' && rnd() < 0.5 ? 'piece' : undefined;
        const qty =
          p.sellType === 'weighed'
            ? 100 + Math.floor(rnd() * 5000)
            : 1000 * (1 + Math.floor(rnd() * 5));
        return line(p, qty, unit);
      });
      const s = priced(lines, settings, rnd() < 0.5);
      let g = 0;
      let n = 0;
      for (const l of s.lines) {
        expect(l.gross - l.vatRemoved - l.discount).toBe(l.net);
        expect(l.net).toBeGreaterThanOrEqual(0);
        g += l.gross;
        n += l.net;
      }
      expect(s.gross).toBe(g);
      expect(s.net).toBe(n);
      expect(s.gross - s.vatRemoved - s.discount).toBe(s.net);
      if (settings.taxStatus === 'non_vat') expect(s.vatIncluded + s.vatExemptSales).toBe(0);
      else expect(s.vatExemptSales).toBeLessThanOrEqual(s.net);
    }
  });
});

describe('payments (FR-022)', () => {
  it('AC-317: GCash ₱100.00 and cash ₱500.00 on ₱380.00, either order', () => {
    const g = { kind: 'gcash', amount: 10000, reference: '1234567890' } as const;
    const c = { kind: 'cash', received: 50000 } as const;
    for (const payments of [
      [g, c],
      [c, g],
    ]) {
      const r = settlePayments(38000, payments);
      expect(r).toEqual({
        ok: true,
        settlement: { cashReceived: 50000, change: 22000, cashApplied: 28000, ewalletTotal: 10000 },
      });
    }
  });

  it('cash only, exact and short', () => {
    expect(settlePayments(4500, [{ kind: 'cash', received: 4500 }])).toMatchObject({
      ok: true,
      settlement: { change: 0, cashApplied: 4500 },
    });
    expect(settlePayments(4500, [{ kind: 'cash', received: 4499 }])).toMatchObject({
      ok: false,
      code: 'PAYMENT_SHORT',
    });
    expect(settlePayments(4500, [])).toMatchObject({ ok: false, code: 'PAYMENT_SHORT' });
  });

  it('refuses two cash payments, e-wallets over the net, bad references and amounts', () => {
    const cash = { kind: 'cash', received: 5000 } as const;
    expect(settlePayments(4500, [cash, cash])).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(
      settlePayments(4500, [{ kind: 'maya', amount: 4600, reference: 'ABC123' }]),
    ).toMatchObject({ ok: false, code: 'VALIDATION', field: 'payments' });
    expect(
      settlePayments(4500, [{ kind: 'gcash', amount: 4500, reference: '12345' }]),
    ).toMatchObject({ ok: false, field: 'payments.0.reference' });
    expect(settlePayments(4500, [{ kind: 'gcash', amount: 0, reference: '123456' }])).toMatchObject(
      { ok: false, field: 'payments.0.amount' },
    );
    expect(settlePayments(4500, [{ kind: 'cash', received: 100_000_001 }])).toMatchObject({
      ok: false,
      field: 'payments.0.received',
    });
  });

  it('a ₱0.00 sale takes no payment', () => {
    expect(settlePayments(0, [])).toMatchObject({ ok: true, settlement: { change: 0 } });
    expect(settlePayments(0, [{ kind: 'cash', received: 100 }])).toMatchObject({
      ok: false,
      code: 'VALIDATION',
    });
  });

  it('keeps e-wallet + received − change = net', () => {
    const rnd = seededRandom(7);
    for (let i = 0; i < 2000; i++) {
      const net = 1 + Math.floor(rnd() * 1_000_000);
      const ew = Math.floor(rnd() * net);
      const received = net - ew + Math.floor(rnd() * 100_000);
      const r = settlePayments(net, [
        { kind: 'cash', received },
        ...(ew > 0 ? [{ kind: 'maya' as const, amount: ew, reference: 'REF0001' }] : []),
      ]);
      if (!r.ok) throw new Error(JSON.stringify(r));
      const s = r.settlement;
      expect(s.ewalletTotal + s.cashReceived - s.change).toBe(net);
      expect(s.cashApplied).toBe(s.cashReceived - s.change);
    }
  });
});
