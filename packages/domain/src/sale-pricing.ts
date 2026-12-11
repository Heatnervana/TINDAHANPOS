// Sale pricing (spec S2 FR-003a, FR-021, FR-022, FR-040a–FR-043; research R-201, R-203). One pure
// function used by the till (preview) and the service (authoritative), so both show the same amounts.
import {
  lineGross,
  percentOf,
  vat,
  type Centavos,
  type MilliUnits,
  type RateHundredths,
} from './money.ts';

export type SellType = 'piece' | 'pack' | 'weighed';
export type LineUnit = 'piece' | 'pack' | 'kg';
export type TaxClass = 'taxable' | 'exempt';
export type TaxStatus = 'non_vat' | 'vat';

/** Bounds (ADR-0002, spec FR-001, FR-003, FR-003a, FR-021, FR-022). */
export const LIMITS = Object.freeze({
  priceMax: 100_000_000, // ₱1,000,000.00
  lineGrossMax: 1_000_000_000, // ₱10,000,000.00
  qtyMilliMax: 100_000_000, // 100,000 units or kg
  cashReceivedMax: 100_000_000, // ₱1,000,000.00
  linesMax: 500,
  paymentsMax: 10,
});

export interface PricingProduct {
  productId: string;
  name: string;
  sellType: SellType;
  price: Centavos;
  piecesPerPack: number | null;
  piecePrice: Centavos | null;
  taxClass: TaxClass;
  scpwdEligible: boolean;
}

export interface PricingSettings {
  taxStatus: TaxStatus;
  vatRate: RateHundredths;
  scpwdRate: RateHundredths;
  scpwdVatRemoval: boolean;
}

export interface CartLineInput {
  productId: string;
  unit: LineUnit;
  /** Milli-units of the line's unit: packs, pieces or kg × 1000. */
  qtyMilli: MilliUnits;
  /** The unit price the cashier saw. The service compares it with the catalog (PRICE_CHANGED). */
  unitPrice: Centavos;
}

export interface PricedLine extends CartLineInput {
  name: string;
  taxClass: TaxClass;
  scpwdApplied: boolean;
  gross: Centavos;
  vatRemoved: Centavos;
  discount: Centavos;
  net: Centavos;
}

export interface PricedSale {
  lines: PricedLine[];
  gross: Centavos;
  vatRemoved: Centavos;
  discount: Centavos;
  net: Centavos;
  /** FR-043, VAT store only (0 otherwise). */
  vatIncluded: Centavos;
  vatExemptSales: Centavos;
}

export type Refusal = {
  ok: false;
  code: 'VALIDATION' | 'PAYMENT_SHORT';
  field: string;
  why: string;
};

export type PaymentInput =
  | { kind: 'cash'; received: Centavos }
  | { kind: 'gcash' | 'maya'; amount: Centavos; reference: string };

export interface Settlement {
  cashReceived: Centavos;
  change: Centavos;
  /** Cash kept by the store: received − change. */
  cashApplied: Centavos;
  ewalletTotal: Centavos;
}

const refuse = (field: string, why: string, code: Refusal['code'] = 'VALIDATION'): Refusal => ({
  ok: false,
  code,
  field,
  why,
});

/** The units a product can be sold in, and the price of each (FR-002). */
export function expectedUnitPrice(p: PricingProduct, unit: LineUnit): Centavos | null {
  switch (p.sellType) {
    case 'piece':
      return unit === 'piece' ? p.price : null;
    case 'pack':
      return unit === 'pack' ? p.price : unit === 'piece' ? p.piecePrice : null;
    case 'weighed':
      return unit === 'kg' ? p.price : null;
  }
}

/** Milli-units of the product's base unit (piece or kg) that a line removes from stock (FR-002). */
export function stockEffect(p: PricingProduct, unit: LineUnit, qtyMilli: MilliUnits): MilliUnits {
  return unit === 'pack' ? qtyMilli * (p.piecesPerPack ?? 1) : qtyMilli;
}

/**
 * Line identity (FR-021): lines that are not weighed with the same product, unit and unit price are
 * one line, at the place of the first; weighed lines are never merged.
 */
export function mergeLines(lines: readonly CartLineInput[]): CartLineInput[] {
  const out: CartLineInput[] = [];
  const index = new Map<string, number>();
  for (const l of lines) {
    if (l.unit === 'kg') {
      out.push({ ...l });
      continue;
    }
    const key = `${l.productId}\u0000${l.unit}\u0000${l.unitPrice}`;
    const at = index.get(key);
    if (at === undefined) {
      index.set(key, out.length);
      out.push({ ...l });
    } else {
      out[at] = { ...out[at]!, qtyMilli: out[at]!.qtyMilli + l.qtyMilli };
    }
  }
  return out;
}

/** One line as sent: product, unit, price and quantity in range; pieces and packs whole. */
function checkLine(
  l: CartLineInput,
  products: ReadonlyMap<string, PricingProduct>,
  f: string,
): Refusal | null {
  const p = products.get(l.productId);
  if (!p) return refuse(`${f}.productId`, 'Unknown product.');
  if (expectedUnitPrice(p, l.unit) === null) return refuse(`${f}.unit`, 'Wrong unit.');
  if (!Number.isSafeInteger(l.unitPrice) || l.unitPrice < 1 || l.unitPrice > LIMITS.priceMax)
    return refuse(`${f}.unitPrice`, 'Price out of range.');
  const q = l.qtyMilli;
  if (!Number.isSafeInteger(q) || q < 1 || q > LIMITS.qtyMilliMax)
    return refuse(`${f}.qtyMilli`, 'Quantity out of range.');
  if (l.unit !== 'kg' && q % 1000 !== 0)
    return refuse(`${f}.qtyMilli`, 'Pieces and packs are whole numbers.');
  return null;
}

/**
 * Prices a cart. Lines are merged first (FR-021). `products` must hold every line's product;
 * prices are taken from the lines (the service checks them against the catalog beforehand).
 */
export function priceSale(
  input: readonly CartLineInput[],
  products: ReadonlyMap<string, PricingProduct>,
  settings: PricingSettings,
  discountOn: boolean,
): { ok: true; sale: PricedSale } | Refusal {
  if (input.length === 0) return refuse('lines', 'The cart is empty.');
  if (input.length > LIMITS.linesMax) return refuse('lines', 'Too many lines.');
  // Each line as sent is checked first, so the field names the sent line and two half pieces
  // cannot pass as one piece (FR-003a); the merged lines are then checked for their totals.
  for (const [i, l] of input.entries()) {
    const refusal = checkLine(l, products, `lines.${i}`);
    if (refusal) return refusal;
  }
  const lines = mergeLines(input);
  const firstSent = (l: CartLineInput) =>
    input.findIndex(
      (x) => x.productId === l.productId && x.unit === l.unit && x.unitPrice === l.unitPrice,
    );
  const vatStore = settings.taxStatus === 'vat';
  const priced: PricedLine[] = [];
  for (const l of lines) {
    const f = `lines.${firstSent(l)}`;
    const p = products.get(l.productId)!;
    const q = l.qtyMilli;
    if (q > LIMITS.qtyMilliMax) return refuse(`${f}.qtyMilli`, 'Quantity out of range.');
    const gross = lineGross(l.unitPrice, q);
    if (gross < 1) return refuse(`${f}.qtyMilli`, 'The line amount rounds to ₱0.00.');
    if (gross > LIMITS.lineGrossMax) return refuse(`${f}.qtyMilli`, 'The line is over the limit.');
    const applied = discountOn && p.scpwdEligible;
    let vatRemoved = 0;
    let discount = 0;
    if (applied) {
      if (vatStore && settings.scpwdVatRemoval && p.taxClass === 'taxable') {
        vatRemoved = vat(gross, settings.vatRate);
        discount = percentOf(gross - vatRemoved, settings.scpwdRate);
      } else {
        discount = percentOf(gross, settings.scpwdRate);
      }
    }
    priced.push({
      ...l,
      name: p.name,
      taxClass: p.taxClass,
      scpwdApplied: applied,
      gross,
      vatRemoved,
      discount,
      net: gross - vatRemoved - discount,
    });
  }
  const sum = (k: 'gross' | 'vatRemoved' | 'discount' | 'net') =>
    priced.reduce((a, l) => a + l[k], 0);
  let vatIncluded = 0;
  let vatExemptSales = 0;
  if (vatStore) {
    let taxableNet = 0;
    for (const l of priced) {
      if (l.taxClass === 'exempt' || l.vatRemoved > 0) vatExemptSales += l.net;
      else taxableNet += l.net;
    }
    vatIncluded = vat(taxableNet, settings.vatRate);
  }
  return {
    ok: true,
    sale: {
      lines: priced,
      gross: sum('gross'),
      vatRemoved: sum('vatRemoved'),
      discount: sum('discount'),
      net: sum('net'),
      vatIncluded,
      vatExemptSales,
    },
  };
}

const REFERENCE = /^[0-9A-Za-z]{6,30}$/;

/** Checks the payments against the net and computes change (FR-022). Order does not matter. */
export function settlePayments(
  net: Centavos,
  payments: readonly PaymentInput[],
): { ok: true; settlement: Settlement } | Refusal {
  if (payments.length > LIMITS.paymentsMax) return refuse('payments', 'Too many payments.');
  if (net === 0 && payments.length > 0) return refuse('payments', 'A ₱0.00 sale takes no payment.');
  let cash: number | null = null;
  let ewalletTotal = 0;
  for (const [i, p] of payments.entries()) {
    const f = `payments.${i}`;
    if (p.kind === 'cash') {
      if (cash !== null) return refuse('payments', 'Only one cash payment is allowed.');
      if (
        !Number.isSafeInteger(p.received) ||
        p.received < 0 ||
        p.received > LIMITS.cashReceivedMax
      )
        return refuse(`${f}.received`, 'Cash received is out of range.');
      cash = p.received;
    } else {
      if (!Number.isSafeInteger(p.amount) || p.amount < 1 || p.amount > LIMITS.priceMax * 10)
        return refuse(`${f}.amount`, 'The e-wallet amount is out of range.');
      if (!REFERENCE.test(p.reference))
        return refuse(`${f}.reference`, 'The reference is 6 to 30 letters or digits.');
      ewalletTotal += p.amount;
    }
  }
  if (ewalletTotal > net) return refuse('payments', 'E-wallet payments are more than the total.');
  const due = net - ewalletTotal;
  const received = cash ?? 0;
  if (received < due) return refuse('payments', 'The payment is short.', 'PAYMENT_SHORT');
  const change = received - due;
  return {
    ok: true,
    settlement: { cashReceived: received, change, cashApplied: received - change, ewalletTotal },
  };
}
