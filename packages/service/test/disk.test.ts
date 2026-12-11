// T024: disk margins (research R-9, FR-043, AC-606).
import { describe, expect, it } from 'vitest';
import { DiskMonitor, Rejection } from '../src/index.ts';

const MB = 1024 * 1024;

function monitor(freeBytes: number, dbBytes: number, now = { t: 0 }) {
  let reads = 0;
  const m = new DiskMonitor({
    freeBytes: () => {
      reads++;
      return freeBytes;
    },
    dbBytes: () => dbBytes,
    nowMs: () => now.t,
  });
  return { m, reads: () => reads, now };
}

describe('DiskMonitor', () => {
  it('is ok above max(500 MB, 3 × DB)', () => {
    expect(monitor(600 * MB, 10 * MB).m.state()).toBe('ok');
    expect(monitor(600 * MB, 300 * MB).m.state()).toBe('warning'); // 3 × 300 = 900 MB
  });

  it('warns between the margins and is critical below max(100 MB, 1.2 × DB)', () => {
    expect(monitor(400 * MB, 10 * MB).m.state()).toBe('warning');
    expect(monitor(90 * MB, 10 * MB).m.state()).toBe('critical');
    expect(monitor(150 * MB, 200 * MB).m.state()).toBe('critical'); // 1.2 × 200 = 240 MB
  });

  it('refuses writes when critical with a retryable DISK_CRITICAL', () => {
    const { m } = monitor(50 * MB, 1 * MB);
    expect(() => m.assertWritable()).toThrow(Rejection);
    try {
      m.assertWritable();
    } catch (e) {
      expect(e).toMatchObject({ code: 'DISK_CRITICAL', retryable: true });
    }
    expect(() => monitor(400 * MB, 1 * MB).m.assertWritable()).not.toThrow();
  });

  it('caches the free-space reading for at most 10 s', () => {
    const { m, reads, now } = monitor(600 * MB, 1 * MB);
    m.state();
    now.t = 9_999;
    m.state();
    expect(reads()).toBe(1);
    now.t = 10_001;
    m.state();
    expect(reads()).toBe(2);
  });

  it('an upgrade needs the snapshot, the critical margin and room for its own writes (review 6)', () => {
    // 100 MB store: snapshot 100 + critical max(100, 120) + writes max(10, 10) = 230 MB.
    expect(monitor(230 * MB, 100 * MB).m.snapshotShortfallBytes()).toBe(0);
    expect(monitor(200 * MB, 100 * MB).m.snapshotShortfallBytes()).toBe(30 * MB);
    // 10 MB store: the 100 MB critical floor dominates: 10 + 100 + 10 = 120 MB.
    expect(monitor(100 * MB, 10 * MB).m.snapshotShortfallBytes()).toBe(20 * MB);
  });
});
