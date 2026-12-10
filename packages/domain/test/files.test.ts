// research R-12: every export or backup file of a training store is named TRAINING-….
import { describe, expect, it } from 'vitest';
import { exportFileName } from '../src/index.ts';

describe('exportFileName', () => {
  it('prefixes training files and leaves real-store files alone', () => {
    expect(exportFileName('training', 'store-20261210-1200.posbak')).toBe(
      'TRAINING-store-20261210-1200.posbak',
    );
    expect(exportFileName('real', 'store-20261210-1200.posbak')).toBe('store-20261210-1200.posbak');
  });

  it('never doubles the prefix', () => {
    expect(exportFileName('training', 'TRAINING-audit.csv')).toBe('TRAINING-audit.csv');
  });
});
