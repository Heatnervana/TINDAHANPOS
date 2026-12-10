import { describe, expect, it } from 'vitest';
import {
  AUDIT_EVENTS,
  generateAudit,
  generateUsers,
  manilaTime,
  type DatasetOptions,
} from '../fixtures/dataset.ts';

const opts: DatasetOptions = { seed: 7, auditEntries: 2000, endUtc: '2026-12-01T00:00:00.000Z' };

describe('synthetic dataset (T010)', () => {
  it('is deterministic for a seed', () => {
    const a = JSON.stringify([...generateAudit(opts, generateUsers(opts))]);
    const b = JSON.stringify([...generateAudit(opts, generateUsers(opts))]);
    expect(a).toBe(b);
  });

  it('creates one owner and at most 20 users with valid usernames', () => {
    const users = generateUsers(opts);
    expect(users.filter((u) => u.role === 'owner')).toHaveLength(1);
    expect(users.length).toBeLessThanOrEqual(20);
    for (const u of users) expect(u.username).toMatch(/^[a-z0-9._-]{3,32}$/);
    expect(new Set(users.map((u) => u.user_id)).size).toBe(users.length);
  });

  it('produces gap-free, time-ordered audit rows with known event codes', () => {
    const rows = [...generateAudit(opts, generateUsers(opts))];
    expect(rows).toHaveLength(2000);
    expect(rows[0]?.event).toBe('store.created');
    rows.forEach((r, i) => {
      expect(r.seq).toBe(i + 1);
      expect(AUDIT_EVENTS).toContain(r.event);
      if (i > 0) expect(r.at_utc >= (rows[i - 1]?.at_utc ?? '')).toBe(true);
    });
    expect(new Set(rows.map((r) => r.entry_id)).size).toBe(rows.length);
  });

  it('formats business time in Asia/Manila (UTC+08:00)', () => {
    expect(manilaTime(Date.parse('2026-01-01T16:30:00.000Z'))).toBe(
      '2026-01-02T00:30:00.000+08:00',
    );
  });
});
