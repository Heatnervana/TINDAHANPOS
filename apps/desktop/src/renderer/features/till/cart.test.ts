// S2/T022: the till cart (spec US3 AC-301–AC-306, FR-021, FR-023a, FR-026; research R-208).
import type { PricingSettings } from '@tindahanpos/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addProduct,
  changeQuantity,
  changeUnit,
  clearCart,
  completionPayload,
  emptyCart,
  priceCart,
  removeLine,
  repriceLines,
  stockWarnings,
  type CartProduct,
} from './cart.ts';
import { Intent } from '../../lib/pos.ts';

const NOODLES: CartProduct = {
  productId: 'p-noodles',
  name: 'Test Pancit Noodles',
  sellType: 'piece',
  price: 1500,
  piecesPerPack: null,
  piecePrice: null,
  taxClass: 'taxable',
  scpwdEligible: true,
  stockMilli: 3000,
};
const CIGS: CartProduct = {
  productId: 'p-cigs',
  name: 'Test Cigarettes 20s',
  sellType: 'pack',
  price: 18000,
  piecesPerPack: 20,
  piecePrice: 1000,
  taxClass: 'taxable',
  scpwdEligible: false,
  stockMilli: 100_000,
};
const RICE: CartProduct = {
  productId: 'p-rice',
  name: 'Test Rice',
  sellType: 'weighed',
  price: 5200,
  piecesPerPack: null,
  piecePrice: null,
  taxClass: 'exempt',
  scpwdEligible: true,
  stockMilli: 25_000,
};
const NON_VAT: PricingSettings = {
  taxStatus: 'non_vat',
  vatRate: 1200,
  scpwdRate: 2000,
  scpwdVatRemoval: true,
};

describe('cart (AC-301–AC-306)', () => {
  it('a scan adds one; the same product, unit and price goes up instead of a new line', () => {
    let c = addProduct(emptyCart(), NOODLES);
    c = addProduct(c, NOODLES);
    c = addProduct(c, CIGS);
    expect(c.lines.map((l) => [l.productId, l.unit, l.qtyMilli])).toEqual([
      ['p-noodles', 'piece', 2000],
      ['p-cigs', 'pack', 1000],
    ]);
  });

  it('a weighed line is always new; a pack line can switch to pieces and then merges', () => {
    let c = addProduct(emptyCart(), RICE, { qtyMilli: 750 });
    c = addProduct(c, RICE, { qtyMilli: 250 });
    expect(c.lines.map((l) => l.qtyMilli)).toEqual([750, 250]);
    expect(() => addProduct(c, RICE)).toThrow(/weight/);
    c = addProduct(c, CIGS, { unit: 'piece' });
    c = addProduct(c, CIGS);
    const pack = c.lines.find((l) => l.unit === 'pack')!;
    c = changeUnit(c, pack.key, 'piece');
    expect(c.lines.filter((l) => l.productId === 'p-cigs')).toEqual([
      expect.objectContaining({ unit: 'piece', qtyMilli: 2000, unitPrice: 1000 }),
    ]);
  });

  it('changes a quantity, removes a line and clears; refuses fractional pieces', () => {
    let c = addProduct(addProduct(emptyCart(), NOODLES), CIGS);
    const [noodles, cigs] = c.lines;
    c = changeQuantity(c, noodles!.key, 5000);
    expect(c.lines[0]!.qtyMilli).toBe(5000);
    expect(() => changeQuantity(c, noodles!.key, 1500)).toThrow(/whole/);
    expect(() => changeQuantity(c, noodles!.key, 0)).toThrow();
    c = removeLine(c, cigs!.key);
    expect(c.lines).toHaveLength(1);
    expect(clearCart().lines).toEqual([]);
  });

  it('prices with the domain rules, with and without the senior/PWD discount', () => {
    let c = addProduct(addProduct(emptyCart(), NOODLES), CIGS);
    const plain = priceCart(c, NON_VAT);
    expect(plain.ok && [plain.sale.gross, plain.sale.discount, plain.sale.net]).toEqual([
      19500, 0, 19500,
    ]);
    c = { ...c, discount: { kind: 'senior', idNumber: 'SC-1', name: 'Test Senior' } };
    const disc = priceCart(c, NON_VAT);
    // Noodles eligible (20% of 15.00 = 3.00); cigarettes not.
    expect(disc.ok && [disc.sale.discount, disc.sale.net]).toEqual([300, 19200]);
    expect(priceCart(emptyCart(), NON_VAT).ok).toBe(false);
  });

  it('warns when a line would take stock below zero (FR-026)', () => {
    let c = addProduct(emptyCart(), NOODLES);
    expect(stockWarnings(c).size).toBe(0);
    c = changeQuantity(c, c.lines[0]!.key, 4000);
    expect([...stockWarnings(c)]).toEqual([c.lines[0]!.key]);
    // Packs count in pieces: 6 packs = 120 pieces > 100.
    let d = addProduct(emptyCart(), CIGS);
    d = changeQuantity(d, d.lines[0]!.key, 6000);
    expect(stockWarnings(d).size).toBe(1);
  });

  it('builds the completion with the confirmed net and change', () => {
    const c = addProduct(addProduct(emptyCart(), NOODLES), NOODLES);
    expect(
      completionPayload(c, 'shift-1', [{ kind: 'cash', received: 5000 }], {
        net: 3000,
        change: 2000,
      }),
    ).toEqual({
      shiftId: 'shift-1',
      lines: [{ productId: 'p-noodles', unit: 'piece', qtyMilli: 2000, unitPrice: 1500 }],
      payments: [{ kind: 'cash', received: 5000 }],
      confirmed: { net: 3000, change: 2000 },
    });
  });
});

describe('a price that changed while the cart was open (review S2-M2)', () => {
  it('takes the new price, merges lines that became the same, and remembers the price', () => {
    let cart = addProduct(emptyCart(), NOODLES);
    // The price rose to ₱18.00 and the next scan came back with it: a second line.
    cart = addProduct(cart, { ...NOODLES, price: 1800 });
    cart = addProduct(cart, CIGS);
    expect(cart.lines).toHaveLength(3);
    // The service says line 0 now costs ₱18.00.
    const next = repriceLines(cart, [{ index: 0, unitPrice: 1800 }]);
    expect(next.lines.map((l) => [l.productId, l.qtyMilli, l.unitPrice])).toEqual([
      ['p-noodles', 2000, 1800],
      ['p-cigs', 1000, CIGS.price],
    ]);
    expect(next.products['p-noodles']!.price).toBe(1800);
    // Each cart row now matches its priced line.
    const priced = priceCart(next, NON_VAT);
    expect(priced.ok && priced.sale.lines.map((l) => l.gross)).toEqual([3600, CIGS.price]);
  });

  it('a piece price of a pack product is remembered as the piece price', () => {
    let cart = addProduct(emptyCart(), CIGS, { unit: 'piece' });
    const pieceIndex = 0;
    cart = repriceLines(cart, [{ index: pieceIndex, unitPrice: 1200 }]);
    expect(cart.products['p-cigs']).toMatchObject({ piecePrice: 1200, price: CIGS.price });
  });
});

describe('the completion opId (FR-023a)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is kept until a response, and is new after a rejection', async () => {
    const sent: string[] = [];
    const answers: unknown[] = [
      { status: 'error', error: { code: 'SERVICE_UNAVAILABLE', message: 'x', retryable: true } },
      { status: 'error', error: { code: 'NO_OPEN_SHIFT', message: 'x', retryable: false } },
    ];
    vi.stubGlobal('window', {
      pos: {
        invoke: (r: { opId: string }) => {
          sent.push(r.opId);
          return Promise.resolve(answers.shift() ?? { status: 'ok', result: {} });
        },
      },
    });
    const intent = new Intent();
    const payload = { shiftId: 's', lines: [], payments: [], confirmed: { net: 0, change: 0 } };
    await intent.send('sale.complete', payload); // no answer: same opId next time
    await intent.send('sale.complete', payload); // refused: finished
    await intent.send('sale.complete', payload); // the next Complete is a new opId
    expect(sent[0]).toBe(sent[1]);
    expect(sent[2]).not.toBe(sent[1]);
  });
});
