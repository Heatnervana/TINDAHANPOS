import { describe, expect, it } from 'vitest';
import { canonicalJson, manilaBusinessTime } from '../src/index.ts';

describe('canonicalJson (research R-7)', () => {
  it('sorts keys recursively and drops whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: 'x' } })).toBe(
      '{"a":{"c":"x","d":[3,{"y":2,"z":1}]},"b":1}',
    );
  });

  it('keeps null, escapes strings and is stable', () => {
    const v = { s: 'Ñ "q"\n', n: null, t: true };
    expect(canonicalJson(v)).toBe(canonicalJson(JSON.parse(JSON.stringify(v))));
    expect(canonicalJson(v)).toBe('{"n":null,"s":"Ñ \\"q\\"\\n","t":true}');
  });

  it('refuses values that have no canonical form', () => {
    expect(() => canonicalJson({ a: undefined })).toThrow();
    expect(() => canonicalJson({ a: Number.NaN })).toThrow();
    expect(() => canonicalJson({ a: Infinity })).toThrow();
    expect(() => canonicalJson({ a: new Date(0) })).toThrow();
    expect(() => canonicalJson({ a: 1n })).toThrow();
  });
});

describe('manilaBusinessTime', () => {
  it('is UTC+08:00 without daylight saving', () => {
    expect(manilaBusinessTime(Date.parse('2026-06-30T16:00:00.000Z'))).toBe(
      '2026-07-01T00:00:00.000+08:00',
    );
    expect(manilaBusinessTime(Date.parse('2026-12-31T15:59:59.999Z'))).toBe(
      '2026-12-31T23:59:59.999+08:00',
    );
  });
});
