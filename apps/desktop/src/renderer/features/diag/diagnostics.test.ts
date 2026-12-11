// T069: the diagnostics rows say "Never" / "Not yet" rather than a blank, and times are Manila.
import { describe, expect, it } from 'vitest';
import { summaryRows, whenText } from './Diagnostics.tsx';

describe('diagnostics rows', () => {
  it('shows Manila time to the minute, or the text for never', () => {
    expect(whenText('2026-12-11T06:03:59.000Z', 'Never')).toBe('2026-12-11 14:03');
    expect(whenText(null, 'Never')).toBe('Never');
    expect(whenText('garbage', 'Not yet')).toBe('Not yet');
  });

  it('labels every FR-050 field', () => {
    const rows = summaryRows({
      appVersion: '0.1.0',
      buildId: '0.1.0+dev.abc1234',
      schemaVersion: null,
      storeId: null,
      dataLocation: 'C:\\ProgramData\\TindahanPOS',
      freeBytes: 5 * 1024 * 1024 * 1024,
      lastIntegrityCheckUtc: null,
      lastBackupUtc: null,
    });
    expect(Object.fromEntries(rows.map(([label, value]) => [label, value]))).toEqual({
      'App version': '0.1.0',
      Build: '0.1.0+dev.abc1234',
      'Data version': 'Not known',
      'Store ID': 'No store yet',
      'Data folder': 'C:\\ProgramData\\TindahanPOS',
      'Free space': '5.0 GB',
      'Last data check': 'Not yet',
      'Last backup': 'Never',
    });
  });

  it('in recovery mode the store was not read: its history is not known, not "never"', () => {
    const rows = summaryRows(
      {
        appVersion: '0.1.0',
        buildId: 'b',
        schemaVersion: null,
        storeId: null,
        dataLocation: 'D',
        freeBytes: 0,
        lastIntegrityCheckUtc: null,
        lastBackupUtc: null,
      },
      false,
    );
    const value = (label: string) => rows.find(([l]) => l === label)?.[1];
    expect(value('Last backup')).toBe('Not known: the store is not open');
    expect(value('Last data check')).toBe('Not known: the store is not open');
    expect(value('Store ID')).toBe('Not known');
  });
});
