// S2/T024: the till cart (spec US3 FR-021, FR-023, FR-026; research R-208). Pure and kept in React
// state only: a cart that was never sent does not survive a restart (OD-204). Amounts come from the
// domain pricing, the same code the service uses to check them.
import {
  expectedUnitPrice,
  isWhole,
  mergeLines,
  priceSale,
  stockEffect,
  type CartLineInput,
  type LineUnit,
  type PaymentInput,
  type PricingProduct,
  type PricingSettings,
} from '@tindahanpos/domain';

export interface CartProduct extends PricingProduct {
  /** Stock in milli-units of the base unit (piece or kg) when the product was found. */
  stockMilli: number;
}

export interface CartLine extends CartLineInput {
  /** A stable key for the row (React key, quantity edits). */
  key: string;
}

export interface Discount {
  kind: 'senior' | 'pwd';
  idNumber: string;
  name: string;
}

export interface Cart {
  lines: CartLine[];
  products: Readonly<Record<string, CartProduct>>;
  discount: Discount | null;
}

let nextKey = 1;
const newKey = () => `line-${nextKey++}`;

export const emptyCart = (): Cart => ({ lines: [], products: {}, discount: null });

/** The unit a scan or a pick adds (AC-301): a piece, a pack, or a weight for weighed goods. */
export const defaultUnit = (p: CartProduct): LineUnit =>
  p.sellType === 'weighed' ? 'kg' : p.sellType === 'pack' ? 'pack' : 'piece';

/** Merges identical lines (FR-021), keeping the key of the first. */
function merged(lines: CartLine[]): CartLine[] {
  const keys = new Map<string, string>();
  for (const l of lines)
    if (l.unit !== 'kg') {
      const id = `${l.productId}\u0000${l.unit}\u0000${l.unitPrice}`;
      if (!keys.has(id)) keys.set(id, l.key);
    }
  let kgAt = 0;
  const kgKeys = lines.filter((l) => l.unit === 'kg').map((l) => l.key);
  return mergeLines(lines).map((l) => ({
    ...l,
    key:
      l.unit === 'kg'
        ? kgKeys[kgAt++]!
        : keys.get(`${l.productId}\u0000${l.unit}\u0000${l.unitPrice}`)!,
  }));
}

export function addProduct(
  cart: Cart,
  product: CartProduct,
  options: { unit?: LineUnit; qtyMilli?: number } = {},
): Cart {
  const unit = options.unit ?? defaultUnit(product);
  if (unit === 'kg' && options.qtyMilli === undefined)
    throw new Error('A weighed product needs a weight');
  const unitPrice = expectedUnitPrice(product, unit);
  if (unitPrice === null) throw new Error('This product is not sold in that unit');
  const qtyMilli = options.qtyMilli ?? 1000;
  checkQuantity(unit, qtyMilli);
  return {
    ...cart,
    products: { ...cart.products, [product.productId]: product },
    lines: merged([
      ...cart.lines,
      { key: newKey(), productId: product.productId, unit, qtyMilli, unitPrice },
    ]),
  };
}

function checkQuantity(unit: LineUnit, qtyMilli: number): void {
  if (!Number.isSafeInteger(qtyMilli) || qtyMilli < 1 || qtyMilli > 100_000_000)
    throw new Error('The quantity is out of range');
  if (unit !== 'kg' && !isWhole(qtyMilli)) throw new Error('Pieces and packs are whole numbers');
}

export function changeQuantity(cart: Cart, key: string, qtyMilli: number): Cart {
  const line = cart.lines.find((l) => l.key === key);
  if (!line) return cart;
  checkQuantity(line.unit, qtyMilli);
  return { ...cart, lines: cart.lines.map((l) => (l.key === key ? { ...l, qtyMilli } : l)) };
}

/** Pack ↔ piece for a pack product (AC-303); the line takes that unit's price. */
export function changeUnit(cart: Cart, key: string, unit: 'pack' | 'piece'): Cart {
  const line = cart.lines.find((l) => l.key === key);
  const product = line ? cart.products[line.productId] : undefined;
  if (!line || !product) return cart;
  const unitPrice = expectedUnitPrice(product, unit);
  if (unitPrice === null) return cart;
  return {
    ...cart,
    lines: merged(cart.lines.map((l) => (l.key === key ? { ...l, unit, unitPrice } : l))),
  };
}

/**
 * The service refused a sale because prices changed (PRICE_CHANGED, by sent line index): the lines
 * take the new prices, lines that became the same merge (FR-021), and the product remembers the price
 * so the next scan or pack ↔ piece switch uses it.
 */
export function repriceLines(
  cart: Cart,
  changes: ReadonlyArray<{ index: number; unitPrice: number }>,
): Cart {
  const products = { ...cart.products };
  const lines = cart.lines.map((l, i) => {
    const change = changes.find((c) => c.index === i);
    if (!change) return l;
    const p = products[l.productId];
    if (p)
      products[l.productId] =
        l.unit === 'piece' && p.sellType === 'pack'
          ? { ...p, piecePrice: change.unitPrice }
          : { ...p, price: change.unitPrice };
    return { ...l, unitPrice: change.unitPrice };
  });
  return { ...cart, products, lines: merged(lines) };
}

export const removeLine = (cart: Cart, key: string): Cart => ({
  ...cart,
  lines: cart.lines.filter((l) => l.key !== key),
});

export const clearCart = (): Cart => emptyCart();

export function priceCart(cart: Cart, settings: PricingSettings) {
  return priceSale(
    cart.lines,
    new Map(Object.entries(cart.products)),
    settings,
    cart.discount !== null,
  );
}

/** Keys of lines that take their product's stock below zero, counting earlier lines (FR-026). */
export function stockWarnings(cart: Cart): Set<string> {
  const used = new Map<string, number>();
  const out = new Set<string>();
  for (const l of cart.lines) {
    const p = cart.products[l.productId];
    if (!p) continue;
    const total = (used.get(l.productId) ?? 0) + stockEffect(p, l.unit, l.qtyMilli);
    used.set(l.productId, total);
    if (total > p.stockMilli) out.add(l.key);
  }
  return out;
}

/** The sale.complete payload (FR-023): what the cashier saw and confirmed. */
export function completionPayload(
  cart: Cart,
  shiftId: string,
  payments: PaymentInput[],
  confirmed: { net: number; change: number },
) {
  return {
    shiftId,
    lines: cart.lines.map(({ productId, unit, qtyMilli, unitPrice }) => ({
      productId,
      unit,
      qtyMilli,
      unitPrice,
    })),
    payments,
    ...(cart.discount ? { discount: cart.discount } : {}),
    confirmed,
  };
}
