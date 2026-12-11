// S2/T014: peso and quantity fields parse to integer centavos and milli-units.
import { describe, expect, it } from 'vitest';
import { pesoInput, quantityInput } from './money-input.ts';

describe('pesoInput', () => {
  it('parses pesos into centavos', () => {
    expect(pesoInput('150')).toEqual({ ok: true, value: 15000 });
    expect(pesoInput('₱1,234.5')).toEqual({ ok: true, value: 123450 });
    expect(pesoInput('0.01', { min: 1 })).toEqual({ ok: true, value: 1 });
  });
  it('refuses empty, malformed and out-of-range amounts with a message', () => {
    expect(pesoInput('').ok).toBe(false);
    expect(pesoInput('12.345').ok).toBe(false);
    expect(pesoInput('abc').ok).toBe(false);
    expect(pesoInput('0', { min: 1, label: 'the price' })).toEqual({
      ok: false,
      message: 'The price must be from ₱0.01 to ₱1,000,000.00.',
    });
  });
});

describe('quantityInput', () => {
  it('pieces are whole; kg has up to 3 decimals', () => {
    expect(quantityInput('3', 'piece')).toEqual({ ok: true, value: 3000 });
    expect(quantityInput('1.5', 'piece').ok).toBe(false);
    expect(quantityInput('0.75', 'kg')).toEqual({ ok: true, value: 750 });
    expect(quantityInput('0.0005', 'kg').ok).toBe(false);
    expect(quantityInput('0', 'kg').ok).toBe(false);
  });
});
