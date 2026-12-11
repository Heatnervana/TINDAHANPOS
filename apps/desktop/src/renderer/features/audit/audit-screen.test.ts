// T059: the audit screen's plain words and date filter.
import { AUDIT_EVENT_CODES } from '@tindahanpos/contracts';
import { describe, expect, it } from 'vitest';
import { describeFilter, shownTime, toFilter } from './AuditScreen.tsx';
import { EVENT_TEXT } from './event-text.ts';

describe('audit screen', () => {
  it('every event code has plain words, and nothing else does', () => {
    expect(Object.keys(EVENT_TEXT).sort()).toEqual([...AUDIT_EVENT_CODES].sort());
  });

  it('Manila dates become a UTC range that includes the whole last day', () => {
    expect(
      toFilter({ fromDate: '2026-12-10', toDate: '2026-12-10', userId: '', event: '' }),
    ).toEqual({ from: '2026-12-09T16:00:00.000Z', to: '2026-12-10T16:00:00.000Z' });
    expect(toFilter({ fromDate: '', toDate: '', userId: 'u1', event: 'auth.signin' })).toEqual({
      userId: 'u1',
      events: ['auth.signin'],
    });
  });

  it('shows the business time without its offset', () => {
    expect(shownTime('2026-12-10T09:05:00.000+08:00')).toBe('2026-12-10 09:05:00');
  });

  it('describes the filter in words for the approving manager (review 6/7)', () => {
    const people = [{ userId: 'u1', displayName: 'Carla Cashier', active: false }];
    expect(
      describeFilter(
        { fromDate: '2026-12-04', toDate: '2026-12-10', userId: 'u1', event: '' },
        people,
      ),
    ).toBe('from 2026-12-04 to 2026-12-10; person: Carla Cashier; what happened: anything');
    expect(describeFilter({ fromDate: '', toDate: '', userId: '', event: 'auth.signin' }, [])).toBe(
      `all dates; person: anyone; what happened: ${EVENT_TEXT['auth.signin']}`,
    );
  });
});
