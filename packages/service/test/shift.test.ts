// S2/T016: shifts (spec US2 AC-201–AC-206, FR-010–FR-012; data-model.md shift).
import { describe, expect, it } from 'vitest';
import { salesStore } from './catalog-fixture.ts';

type Current = {
  shift: null | {
    shiftId: string;
    openedByName: string;
    mine: boolean;
    float: number;
    businessDate: string;
  };
};

describe('shift.open (AC-201, AC-202)', () => {
  it('opens a shift in the person’s name, audited, visible to all', () => {
    const s = salesStore();
    const { shiftId } = s.ok<{ shiftId: string }>(
      s.as('cashier').w('shift.open', { float: 100000 }),
    );
    expect(s.ok<Current>(s.as('cashier').r('shift.current')).shift).toMatchObject({
      shiftId,
      openedByName: 'Cris Cashier',
      mine: true,
      float: 100000,
      businessDate: '2026-12-10',
    });
    expect(s.ok<Current>(s.as('owner').r('shift.current')).shift).toMatchObject({ mine: false });
    expect(s.fx.lastAudit()).toMatchObject({ event: 'shift.opened', actor_user_id: s.ids.cashier });
    expect(JSON.parse(s.fx.lastAudit()!.detail_json)).toEqual({ shiftId, float: 100000 });
  });

  it('refuses a second open shift, naming who has it and since when', () => {
    const s = salesStore();
    s.ok(s.as('cashier').w('shift.open', { float: 0 }));
    for (const who of ['owner', 'cashier', 'cashier2'] as const)
      expect(s.as(who).w('shift.open', { float: 500 })).toMatchObject({
        status: 'rejected',
        error: {
          code: 'SHIFT_ALREADY_OPEN',
          details: { name: 'Cris Cashier', openedUtc: '2026-12-10T01:00:00.000Z' },
        },
      });
    expect(s.count('shift')).toBe(1);
  });

  it('uses the Manila business date and refuses a negative float', () => {
    const s = salesStore({ startUtc: '2026-12-10T17:00:00.000Z' }); // 01:00 Manila, Dec 11
    expect(s.as('cashier').w('shift.open', { float: -1 })).toMatchObject({
      error: { code: 'VALIDATION' },
    });
    s.ok(s.as('cashier').w('shift.open', { float: 0 }));
    expect(s.ok<Current>(s.as('cashier').r('shift.current')).shift?.businessDate).toBe(
      '2026-12-11',
    );
  });

  it('a same-opId retry returns the same shift', () => {
    const s = salesStore();
    const opId = '01937a00-0000-7000-8000-00000000c001';
    const first = s.as('cashier').op(opId, 'shift.open', { float: 100 });
    expect(s.as('cashier').op(opId, 'shift.open', { float: 100 })).toEqual(first);
    expect(s.count('shift')).toBe(1);
  });
});

describe('shift.close (AC-203, AC-204, AC-206)', () => {
  it('closes with counted, expected and variance, audited; then it is read-only', () => {
    const s = salesStore();
    const { shiftId } = s.ok<{ shiftId: string }>(
      s.as('cashier').w('shift.open', { float: 100000 }),
    );
    const closed = s.as('cashier').w('shift.close', { shiftId, counted: 99000 });
    expect(closed).toMatchObject({
      status: 'ok',
      result: { float: 100000, netCash: 0, expected: 100000, counted: 99000, variance: -1000 },
    });
    expect(s.fx.lastAudit()).toMatchObject({ event: 'shift.closed', actor_user_id: s.ids.cashier });
    expect(JSON.parse(s.fx.lastAudit()!.detail_json)).toEqual({
      shiftId,
      float: 100000,
      netCash: 0,
      expected: 100000,
      counted: 99000,
      variance: -1000,
    });
    expect(s.ok<Current>(s.as('cashier').r('shift.current')).shift).toBeNull();
    expect(s.as('owner').w('shift.close', { shiftId, counted: 100000 })).toMatchObject({
      error: { code: 'SHIFT_CLOSED' },
    });
    // A closed shift's figures cannot be changed, even directly in the file (AC-206).
    expect(() => s.fx.db.prepare('UPDATE shift SET counted = 100000').run()).toThrow();
    // A new shift can open.
    s.ok(s.as('cashier2').w('shift.open', { float: 0 }));
  });

  it('a cashier cannot close another person’s shift (refused, audited); a manager can', () => {
    const s = salesStore();
    const { shiftId } = s.ok<{ shiftId: string }>(s.as('cashier').w('shift.open', { float: 0 }));
    expect(s.as('cashier2').w('shift.close', { shiftId, counted: 0 })).toMatchObject({
      status: 'rejected',
      error: { code: 'PERMISSION_DENIED' },
    });
    expect(s.fx.lastAudit()).toMatchObject({
      event: 'permission.denied',
      actor_user_id: s.ids.cashier2,
      target: `shift:${shiftId}`,
    });
    expect(s.ok<Current>(s.as('cashier').r('shift.current')).shift).not.toBeNull();
    expect(s.as('manager').w('shift.close', { shiftId, counted: 0 })).toMatchObject({
      status: 'ok',
      result: { variance: 0 },
    });
  });

  it('refuses an unknown shift', () => {
    const s = salesStore();
    expect(
      s
        .as('owner')
        .w('shift.close', { shiftId: '01937a00-0000-7000-8000-00000000ffff', counted: 0 }),
    ).toMatchObject({ error: { code: 'NOT_FOUND' } });
  });
});
