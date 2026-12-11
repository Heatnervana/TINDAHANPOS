// Money and quantity arithmetic (ADR-0002, research S2/R-201). This module is the only place that
// divides money. Money is integer centavos, quantities are integer milli-units, rates are integer
// hundredths of a percent (20.00% = 2000). Rounding is half away from zero, done exactly in BigInt.

/** Integer centavos (PHP). */
export type Centavos = number;
/** Integer milli-units of a product's base unit (piece or kg), or packs × 1000 on a pack line. */
export type MilliUnits = number;
/** Integer hundredths of a percent: 20.00% = 2000, 12.00% = 1200. */
export type RateHundredths = number;

function int(name: string, v: number): bigint {
  if (!Number.isSafeInteger(v)) throw new RangeError(`${name} must be a safe integer, got ${v}`);
  return BigInt(v);
}

/** round half away from zero (a × b ÷ c), exact. Throws when the result is not a safe integer. */
export function mulDivRound(a: number, b: number, c: number): number {
  const n = int('a', a) * int('b', b);
  const d = int('c', c);
  if (d === 0n) throw new RangeError('division by zero');
  const negative = n < 0n !== d < 0n;
  const an = n < 0n ? -n : n;
  const ad = d < 0n ? -d : d;
  let q = an / ad;
  if ((an % ad) * 2n >= ad) q += 1n;
  const r = negative ? -q : q;
  const out = Number(r);
  if (!Number.isSafeInteger(out)) throw new RangeError('result is not a safe integer');
  return out;
}

/** Line gross: price × quantity in milli-units ÷ 1000 (FR-021). */
export function lineGross(price: Centavos, qty: MilliUnits): Centavos {
  return mulDivRound(price, qty, 1000);
}

/** A percentage of an amount: amount × rate ÷ 10000 (FR-040a). */
export function percentOf(amount: Centavos, rate: RateHundredths): Centavos {
  return mulDivRound(amount, rate, 10000);
}

/** The VAT-exclusive part of a VAT-inclusive amount (FR-040a; the only VAT rule). */
export function vatExclusive(amount: Centavos, vatRate: RateHundredths): Centavos {
  return mulDivRound(amount, 10000, 10000 + vatRate);
}

/** The VAT inside a VAT-inclusive amount: amount − VAT-exclusive(amount). */
export function vat(amount: Centavos, vatRate: RateHundredths): Centavos {
  return amount - vatExclusive(amount, vatRate);
}

function grouped(abs: bigint): string {
  const pesos = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const cents = (abs % 100n).toString().padStart(2, '0');
  return `${pesos}.${cents}`;
}

/** ₱1,234.50; negative amounts as −₱10.00. */
export function formatPeso(amount: Centavos): string {
  const v = int('amount', amount);
  return `${v < 0n ? '−' : ''}₱${grouped(v < 0n ? -v : v)}`;
}

/** The raw-printer form (ASCII): P1,234.50 and -P10.00. The ₱ glyph needs device tests (SPK-08). */
export function formatPesoRaw(amount: Centavos): string {
  const v = int('amount', amount);
  return `${v < 0n ? '-' : ''}P${grouped(v < 0n ? -v : v)}`;
}

/** Peso text without the sign: 1,234.50 (for inputs and receipts' columns). */
export function formatAmount(amount: Centavos): string {
  const v = int('amount', amount);
  return `${v < 0n ? '-' : ''}${grouped(v < 0n ? -v : v)}`;
}

/** A rate in hundredths of a percent as text with 2 decimals: 2000 → "20.00" (no floating point). */
export function formatRate(hundredths: number): string {
  const v = int('rate', hundredths);
  const abs = v < 0n ? -v : v;
  return `${v < 0n ? '-' : ''}${(abs / 100n).toString()}.${(abs % 100n).toString().padStart(2, '0')}`;
}

/** Rounds a non-negative amount up to a whole step (quick cash amounts): 24900, 10000 → 30000. */
export function roundUpTo(amount: Centavos, step: Centavos): Centavos {
  const a = int('amount', amount);
  const s = int('step', step);
  if (a < 0n || s < 1n) throw new RangeError('roundUpTo: amount ≥ 0 and step ≥ 1');
  const r = a % s;
  return Number(r === 0n ? a : a + s - r);
}

/**
 * Parses a peso amount typed by a person ("15", "15.5", "1,234.50") into centavos. Returns null for
 * anything else (more than 2 decimals, letters, a minus sign, empty). No floating point.
 */
export function parsePeso(text: string): Centavos | null {
  const t = text.trim().replace(/^₱|^P/i, '').replace(/,/g, '');
  const m = /^(\d{1,13})(?:\.(\d{0,2}))?$/.exec(t);
  if (!m) return null;
  const v = BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0');
  const out = Number(v);
  return Number.isSafeInteger(out) ? out : null;
}

/**
 * Parses a quantity with up to 3 decimals ("0.75", "2", "1.250") into milli-units. Returns null
 * for anything else. No floating point.
 */
export function parseQuantity(text: string): MilliUnits | null {
  const m = /^(\d{1,9})(?:\.(\d{0,3}))?$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 1000 + Number((m[2] ?? '').padEnd(3, '0') || '0');
}

/** 750 → "0.750", 3000 → "3" (whole) or "3.000" when `fixed`. */
export function formatQuantity(qty: MilliUnits, fixed = false): string {
  const v = int('qty', qty);
  const neg = v < 0n;
  const a = neg ? -v : v;
  const whole = (a / 1000n).toString();
  const frac = (a % 1000n).toString().padStart(3, '0');
  const body = !fixed && frac === '000' ? whole : `${whole}.${frac}`;
  return `${neg ? '-' : ''}${body}`;
}

/** True when a milli-unit quantity is a whole number of units. */
export function isWhole(qty: MilliUnits): boolean {
  return Number.isSafeInteger(qty) && qty % 1000 === 0;
}

/** A small seeded PRNG (mulberry32) for generated test cases; not for anything secret. */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
