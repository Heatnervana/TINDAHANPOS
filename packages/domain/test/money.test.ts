// S2/T003: the money module (research R-201, ADR-0002, spec FR-021, FR-040a).
import { describe, expect, it } from 'vitest';
import {
  formatPeso,
  formatRate,
  roundUpTo,
  formatPesoRaw,
  formatQuantity,
  lineGross,
  mulDivRound,
  parsePeso,
  parseQuantity,
  percentOf,
  seededRandom,
  vat,
  vatExclusive,
} from '../src/index.ts';

describe('mulDivRound (half away from zero)', () => {
  it('rounds halves away from zero, both signs', () => {
    expect(mulDivRound(5, 1, 2)).toBe(3); // 2.5 → 3
    expect(mulDivRound(-5, 1, 2)).toBe(-3); // −2.5 → −3
    expect(mulDivRound(7, 1, 2)).toBe(4); // 3.5 → 4
    expect(mulDivRound(1, 1, 3)).toBe(0); // 0.33 → 0
    expect(mulDivRound(2, 1, 3)).toBe(1); // 0.67 → 1
    expect(mulDivRound(-2, 1, 3)).toBe(-1);
    expect(mulDivRound(0, 5, 7)).toBe(0);
  });

  it('computes exactly where a double would not (BigInt intermediate)', () => {
    // 100,000,000 centavos × 100,000,000 milli: 1e16 exceeds 2^53 in the product.
    expect(mulDivRound(100_000_000, 100_000_000, 1000)).toBe(10_000_000_000_000);
    expect(mulDivRound(9_007_199_254_740_991, 3, 3)).toBe(9_007_199_254_740_991);
  });

  it('refuses non-integers, a zero divisor and unsafe results', () => {
    expect(() => mulDivRound(1.5, 1, 1)).toThrow();
    expect(() => mulDivRound(1, 1, 0)).toThrow();
    expect(() => mulDivRound(Number.MAX_SAFE_INTEGER, 2, 1)).toThrow();
  });
});

describe('lineGross (FR-021)', () => {
  it('is price × milli-units ÷ 1000, rounded half away from zero', () => {
    expect(lineGross(1500, 3000)).toBe(4500); // 3 × ₱15.00
    expect(lineGross(5200, 750)).toBe(3900); // 0.750 kg × ₱52.00
    expect(lineGross(4999, 333)).toBe(1665); // 1664.667 → 1665
    expect(lineGross(1, 500)).toBe(1); // 0.5 → 1
    expect(lineGross(1, 499)).toBe(0); // rounds to ₱0.00 (refused by pricing)
  });
});

describe('percentOf and VAT extraction (FR-040a)', () => {
  it('applies a rate in hundredths of a percent', () => {
    expect(percentOf(10000, 2000)).toBe(2000); // 20% of ₱100.00
    expect(percentOf(1786, 2000)).toBe(357); // 357.2
    expect(percentOf(10013, 2000)).toBe(2003); // 2002.6
    expect(percentOf(25, 2000)).toBe(5);
    expect(percentOf(1000, 0)).toBe(0);
    expect(percentOf(1000, 10000)).toBe(1000);
  });

  it('extracts VAT with the one rule, including the spec examples', () => {
    expect(vatExclusive(11200, 1200)).toBe(10000);
    expect(vat(11200, 1200)).toBe(1200);
    expect(vatExclusive(2000, 1200)).toBe(1786); // 1785.71
    expect(vat(2000, 1200)).toBe(214);
    expect(vatExclusive(11214, 1200)).toBe(10013); // 10012.5 → 10013
    expect(vat(11214, 1200)).toBe(1201);
    expect(vatExclusive(14, 1200)).toBe(13); // 12.5 → 13
    expect(vat(14, 1200)).toBe(1);
    expect(vat(5600, 1200)).toBe(600);
  });

  it('keeps VAT-exclusive + VAT = amount over generated cases', () => {
    const rnd = seededRandom(20261211);
    for (let i = 0; i < 5000; i++) {
      const amount = Math.floor(rnd() * 1_000_000_000);
      const rate = 1 + Math.floor(rnd() * 5000);
      const ex = vatExclusive(amount, rate);
      expect(ex + vat(amount, rate)).toBe(amount);
      expect(ex).toBeGreaterThanOrEqual(0);
      expect(ex).toBeLessThanOrEqual(amount);
    }
  });
});

describe('formatPeso', () => {
  it('formats centavos with the peso sign and grouping', () => {
    expect(formatPeso(123450)).toBe('₱1,234.50');
    expect(formatPeso(5)).toBe('₱0.05');
    expect(formatPeso(0)).toBe('₱0.00');
    expect(formatPeso(-1000)).toBe('−₱10.00');
    expect(formatPeso(100_000_000_000)).toBe('₱1,000,000,000.00');
  });

  it('has a raw-printer form with P for the peso sign', () => {
    expect(formatPesoRaw(123450)).toBe('P1,234.50');
    expect(formatPesoRaw(-1000)).toBe('-P10.00');
  });
});

describe('typed input (no floating point)', () => {
  it('parses pesos into centavos', () => {
    expect(parsePeso('15')).toBe(1500);
    expect(parsePeso('15.5')).toBe(1550);
    expect(parsePeso('₱1,234.50')).toBe(123450);
    expect(parsePeso('0.01')).toBe(1);
    expect(parsePeso('0.10')).toBe(10);
    for (const bad of ['', '1.234', '-5', 'abc', '1e3', '12.', '.5', '4800000000017000'])
      expect(parsePeso(bad), bad).toBe(bad === '12.' ? 1200 : null);
  });

  it('parses quantities into milli-units and formats them back', () => {
    expect(parseQuantity('0.75')).toBe(750);
    expect(parseQuantity('2')).toBe(2000);
    expect(parseQuantity('1.250')).toBe(1250);
    expect(parseQuantity('1.2345')).toBeNull();
    expect(parseQuantity('-1')).toBeNull();
    expect(formatQuantity(750)).toBe('0.75'.padEnd(5, '0'));
    expect(formatQuantity(3000)).toBe('3');
    expect(formatQuantity(3000, true)).toBe('3.000');
  });
});

describe('integer helpers for screens (no floating point, review S2)', () => {
  it('formatRate shows hundredths of a percent with 2 decimals', () => {
    expect([
      formatRate(2000),
      formatRate(1250),
      formatRate(5),
      formatRate(0),
      formatRate(10000),
    ]).toEqual(['20.00', '12.50', '0.05', '0.00', '100.00']);
  });

  it('roundUpTo rounds an amount up to a whole step', () => {
    expect([
      roundUpTo(24900, 10000),
      roundUpTo(30000, 10000),
      roundUpTo(1, 50000),
      roundUpTo(0, 100),
    ]).toEqual([30000, 30000, 50000, 0]);
  });
});
