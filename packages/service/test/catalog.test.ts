// S2/T012: the catalog (spec US1 AC-101–AC-107, FR-001–FR-006; data-model.md product, barcode,
// stock_movement).
import { describe, expect, it } from 'vitest';
import { PRODUCTS, salesStore } from './catalog-fixture.ts';

type View = {
  productId: string;
  name: string;
  active: boolean;
  barcodes: string[];
  stockMilli: number;
  price: number;
};

describe('product.create (AC-101–AC-104)', () => {
  it('adds piece, pack and weighed products with barcodes and opening stock', () => {
    const s = salesStore();
    const ids = s.addCatalog();
    const list = s.ok<View[]>(s.as('owner').r('product.list'));
    expect(list.map((p) => [p.name, p.stockMilli, p.barcodes])).toEqual([
      ['Test Bath Soap', 0, ['SOAP0001']],
      ['Test Cigarettes 20s', 100_000, ['4800000000024']],
      ['Test Pancit Noodles', 24_000, ['4800000000017']],
      ['Test Rice Dinorado', 25_000, []],
    ]);
    expect(list.find((p) => p.productId === ids.cigarettes)).toMatchObject({
      sellType: 'pack',
      price: 18000,
      piecesPerPack: 20,
      piecePrice: 1000,
    });
    expect(s.count('stock_movement')).toBe(3);
    const created = s.fx.audit().filter((a) => a.event === 'product.created');
    expect(created).toHaveLength(4);
    expect(created[0]).toMatchObject({ result: 'ok', actor_user_id: s.ids.owner });
    expect(JSON.parse(created[0]!.detail_json)).toMatchObject({
      name: 'Test Pancit Noodles',
      price: 1500,
      barcodes: ['4800000000017'],
      openingStockMilli: 24_000,
    });
  });

  it('refuses a barcode another product has, active or not, naming it (AC-102)', () => {
    const s = salesStore();
    const ids = s.addCatalog();
    const taken = s.as('manager').w('product.create', {
      ...PRODUCTS.soap,
      name: 'Other soap',
      barcodes: ['4800000000017'],
    });
    expect(taken).toMatchObject({
      status: 'rejected',
      error: { code: 'BARCODE_TAKEN', details: { productName: 'Test Pancit Noodles' } },
    });
    s.ok(s.as('owner').w('product.update', { productId: ids.noodles, active: false }));
    expect(
      s
        .as('owner')
        .w('product.create', { ...PRODUCTS.soap, name: 'X', barcodes: ['4800000000017'] }),
    ).toMatchObject({ error: { code: 'BARCODE_TAKEN' } });
    expect(s.count('product')).toBe(4);
  });

  it('checks pack fields, whole opening stock and the price range (FR-001–FR-003a)', () => {
    const s = salesStore();
    const bad = [
      { ...PRODUCTS.cigarettes, piecesPerPack: undefined },
      { ...PRODUCTS.noodles, piecePrice: 100 },
      { ...PRODUCTS.noodles, openingStockMilli: 1500 },
      { ...PRODUCTS.noodles, price: 0 },
      { ...PRODUCTS.noodles, price: 100_000_001 },
      { ...PRODUCTS.noodles, name: '' },
      { ...PRODUCTS.noodles, barcodes: ['12-34'] },
      { ...PRODUCTS.noodles, barcodes: ['ABCD', 'ABCD'] },
    ];
    for (const p of bad)
      expect(s.as('owner').w('product.create', p), JSON.stringify(p)).toMatchObject({
        status: 'rejected',
        error: { code: 'VALIDATION' },
      });
    // A weighed product may start with a fractional stock.
    expect(
      s.as('owner').w('product.create', { ...PRODUCTS.rice, openingStockMilli: 1250 }),
    ).toMatchObject({ status: 'ok' });
    expect(s.count('product')).toBe(1);
  });

  it('a same-opId retry returns the same product and adds nothing', () => {
    const s = salesStore();
    const opId = '01937a00-0000-7000-8000-00000000b001';
    const first = s.as('owner').op(opId, 'product.create', PRODUCTS.noodles);
    expect(s.as('owner').op(opId, 'product.create', PRODUCTS.noodles)).toEqual(first);
    expect([s.count('product'), s.count('barcode'), s.count('stock_movement')]).toEqual([1, 1, 1]);
  });
});

describe('product.update (AC-105, AC-106)', () => {
  it('changes price and barcodes, audited with before and after of the changed fields', () => {
    const s = salesStore();
    const ids = s.addCatalog();
    s.ok(
      s.as('manager').w('product.update', {
        productId: ids.noodles,
        price: 1600,
        addBarcodes: ['4800000000031'],
        removeBarcodes: ['4800000000017'],
      }),
    );
    const view = s
      .ok<View[]>(s.as('owner').r('product.list'))
      .find((p) => p.productId === ids.noodles);
    expect(view).toMatchObject({ price: 1600, barcodes: ['4800000000031'] });
    const a = s.fx.lastAudit()!;
    expect(a).toMatchObject({ event: 'product.updated', actor_user_id: s.ids.manager });
    expect(JSON.parse(a.detail_json)).toEqual({
      productId: ids.noodles,
      before: { price: 1500, barcodes: ['4800000000017'] },
      after: { price: 1600, barcodes: ['4800000000031'] },
    });
    // The old code is free again.
    expect(
      s.as('owner').w('product.create', { ...PRODUCTS.soap, barcodes: ['4800000000017'] }),
    ).toMatchObject({ status: 'ok' });
  });

  it('turns a product off and on; off products are not found at the till (AC-106)', () => {
    const s = salesStore();
    const ids = s.addCatalog();
    s.ok(s.as('owner').w('product.update', { productId: ids.noodles, active: false }));
    expect(s.as('cashier').r('product.lookup', { barcode: '4800000000017' })).toMatchObject({
      result: { products: [] },
    });
    expect(s.ok<View[]>(s.as('owner').r('product.list')).map((p) => p.name)).not.toContain(
      'Test Pancit Noodles',
    );
    expect(
      s
        .ok<View[]>(s.as('owner').r('product.list', { includeInactive: true }))
        .find((p) => p.productId === ids.noodles),
    ).toMatchObject({ active: false });
    s.ok(s.as('owner').w('product.update', { productId: ids.noodles, active: true }));
    expect(
      s.ok<{ products: View[] }>(s.as('cashier').r('product.lookup', { barcode: '4800000000017' }))
        .products,
    ).toHaveLength(1);
  });

  it('allows opening stock once, before any other movement (FR-004)', () => {
    const s = salesStore();
    const ids = s.addCatalog();
    s.ok(s.as('owner').w('product.update', { productId: ids.soap, openingStockMilli: 6000 }));
    for (const productId of [ids.soap, ids.noodles])
      expect(
        s.as('owner').w('product.update', { productId, openingStockMilli: 1000 }),
      ).toMatchObject({ status: 'rejected', error: { code: 'OPENING_STOCK_LOCKED' } });
  });

  it('refuses unknown products, a piece price on a piece product and foreign barcodes', () => {
    const s = salesStore();
    const ids = s.addCatalog();
    expect(
      s.as('owner').w('product.update', {
        productId: '01937a00-0000-7000-8000-00000000ffff',
        price: 100,
      }),
    ).toMatchObject({ error: { code: 'NOT_FOUND' } });
    expect(
      s.as('owner').w('product.update', { productId: ids.noodles, piecePrice: 100 }),
    ).toMatchObject({ error: { code: 'VALIDATION' } });
    expect(
      s.as('owner').w('product.update', { productId: ids.noodles, removeBarcodes: ['SOAP0001'] }),
    ).toMatchObject({ error: { code: 'VALIDATION' } });
    expect(
      s.as('owner').w('product.update', { productId: ids.noodles, addBarcodes: ['SOAP0001'] }),
    ).toMatchObject({
      error: { code: 'BARCODE_TAKEN', details: { productName: 'Test Bath Soap' } },
    });
  });
});

describe('permissions and lookup (FR-006, AC-107)', () => {
  it('a cashier cannot manage products (refused and audited) but can look them up', () => {
    const s = salesStore();
    const ids = s.addCatalog();
    const denied = [
      s.as('cashier').w('product.create', PRODUCTS.noodles),
      s.as('cashier').w('product.update', { productId: ids.noodles, price: 1 }),
      s.as('cashier').r('product.list'),
    ];
    for (const d of denied)
      expect(d).toMatchObject({ status: 'rejected', error: { code: 'PERMISSION_DENIED' } });
    expect(s.fx.audit().filter((a) => a.event === 'permission.denied')).toHaveLength(3);
    expect(
      s.ok<{ products: View[] }>(s.as('cashier').r('product.lookup', { query: 'PANCIT' })).products,
    ).toMatchObject([{ productId: ids.noodles, stockMilli: 24_000 }]);
  });

  it('finds by exact barcode and by a name fragment, at most 50, with ñ and literal %', () => {
    const s = salesStore();
    s.addCatalog();
    s.ok(
      s
        .as('owner')
        .w('product.create', { ...PRODUCTS.soap, name: 'Test Piña Juice 100%', barcodes: [] }),
    );
    for (let i = 0; i < 55; i++)
      s.ok(
        s.as('owner').w('product.create', {
          ...PRODUCTS.soap,
          name: `Bulk item ${String(i).padStart(2, '0')}`,
          barcodes: [],
        }),
      );
    const find = (payload: object) =>
      s.ok<{ products: View[] }>(s.as('cashier').r('product.lookup', payload)).products;
    expect(find({ barcode: 'SOAP0001' }).map((p) => p.name)).toEqual(['Test Bath Soap']);
    expect(find({ barcode: 'soap0001' })).toEqual([]); // exact
    expect(find({ query: 'PIÑA' }).map((p) => p.name)).toEqual(['Test Piña Juice 100%']);
    expect(find({ query: '0%' }).map((p) => p.name)).toEqual(['Test Piña Juice 100%']);
    const bulk = find({ query: 'bulk' });
    expect(bulk).toHaveLength(50);
    expect(bulk[0]!.name).toBe('Bulk item 00');
    expect(s.as('cashier').r('product.lookup', { query: 'b' })).toMatchObject({
      error: { code: 'VALIDATION' },
    });
  });
});
