// S2/T002: a store with staff signed in and a synthetic catalog (names, codes and prices are
// invented). Built on store-fixture.ts; products are created through product.create.
import {
  fakeClock,
  OWNER_PASSWORD,
  PASSWORDS,
  PINS,
  realStore,
  type Response,
} from './store-fixture.ts';
import type { PrinterAdapter } from '../src/index.ts';

export const PRODUCTS = {
  noodles: {
    name: 'Test Pancit Noodles',
    sellType: 'piece',
    price: 1500,
    taxClass: 'taxable',
    scpwdEligible: true,
    barcodes: ['4800000000017'],
    openingStockMilli: 24_000,
  },
  cigarettes: {
    name: 'Test Cigarettes 20s',
    sellType: 'pack',
    price: 18000,
    piecesPerPack: 20,
    piecePrice: 1000,
    taxClass: 'taxable',
    scpwdEligible: false,
    barcodes: ['4800000000024'],
    openingStockMilli: 100_000,
  },
  rice: {
    name: 'Test Rice Dinorado',
    sellType: 'weighed',
    price: 5200,
    taxClass: 'exempt',
    scpwdEligible: true,
    barcodes: [],
    openingStockMilli: 25_000,
  },
  soap: {
    name: 'Test Bath Soap',
    sellType: 'piece',
    price: 11200,
    taxClass: 'taxable',
    scpwdEligible: true,
    barcodes: ['SOAP0001'],
  },
} as const;

export type ProductKey = keyof typeof PRODUCTS;

/** A real store with owner, manager and two cashiers signed in, each on their own window. */
export function salesStore(options: { startUtc?: string; printer?: () => PrinterAdapter } = {}) {
  const fx = realStore({
    ...(options.startUtc ? { clock: fakeClock(Date.parse(options.startUtc)) } : {}),
    ...(options.printer ? { printer: options.printer } : {}),
  });
  const ids = fx.staff();
  const tokens = {
    owner: fx.signIn(ids.owner, OWNER_PASSWORD, 1),
    manager: fx.signIn(ids.manager, PASSWORDS.manager, 2),
    cashier: fx.signIn(ids.cashier, PINS.cashier, 3),
    cashier2: fx.signIn(ids.cashier2, PINS.cashier2, 4),
  };
  const windows = { owner: 1, manager: 2, cashier: 3, cashier2: 4 } as const;
  type Who = keyof typeof tokens;
  const as = (who: Who) => ({
    w: (type: string, payload: unknown) => fx.w(type, payload, tokens[who], windows[who]),
    r: (type: string, payload: unknown = {}) => fx.r(type, payload, tokens[who], windows[who]),
    /** Sends with a chosen opId (replays). */
    op: (opId: string, type: string, payload: unknown) =>
      fx.send({ opId, type, v: 1, payload, session: tokens[who] }, windows[who]),
  });
  const ok = <T>(res: Response): T => {
    if (res.status !== 'ok') throw new Error(`expected ok: ${JSON.stringify(res.error)}`);
    return res.result as T;
  };
  const products = {} as Record<ProductKey, string>;
  /** Adds the synthetic catalog as the owner. */
  const addCatalog = () => {
    for (const [key, p] of Object.entries(PRODUCTS))
      products[key as ProductKey] = ok<{ productId: string }>(
        as('owner').w('product.create', p),
      ).productId;
    return products;
  };
  const count = (table: string) =>
    (fx.db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
  return { fx, ids, tokens, as, ok, products, addCatalog, count };
}

export type SalesStore = ReturnType<typeof salesStore>;
