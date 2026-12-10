import { describe, expect, it } from 'vitest';
import { formatBuildId } from '../build-info.ts';

describe('formatBuildId (FR-052)', () => {
  it('combines version, build number and short sha', () => {
    expect(formatBuildId('0.1.0', '42', 'c0d958d1234', false)).toBe('0.1.0+42.c0d958d');
  });

  it('marks local and dirty builds', () => {
    expect(formatBuildId('0.1.0', 'dev', 'c0d958d', true)).toBe('0.1.0+dev.c0d958d.dirty');
  });

  it.each([
    ['1.0', '1', 'c0d958d'],
    ['0.1.0', 'nightly', 'c0d958d'],
    ['0.1.0', '1', 'XYZ'],
  ])('rejects malformed parts %s / %s / %s', (v, b, s) => {
    expect(() => formatBuildId(v, b, s, false)).toThrow();
  });
});
