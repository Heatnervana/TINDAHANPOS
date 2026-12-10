// T042a: settings.update for business, register and idle lock per role, with before/after values in
// the audit (FR-032), validation of the business fields, and session.touch.
import { describe, expect, it } from 'vitest';
import { OWNER_PASSWORD, PASSWORDS, PINS, realStore } from './store-fixture.ts';

const detail = (json: string | undefined) => JSON.parse(json ?? '{}') as Record<string, unknown>;

describe('settings.update', () => {
  it('the owner edits the business details; the audit holds before and after', () => {
    const fx = realStore();
    const owner = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    const business = {
      name: 'Aling Nena Store',
      tradeName: 'Nena',
      address: 'Purok 3, Synthetic City',
      branchCode: '00001',
    };
    expect(fx.w('settings.update', { business }, owner)).toMatchObject({ status: 'ok' });
    expect(
      fx.db
        .prepare(
          'SELECT business_name, trade_name, address, branch_code, tin, rdo_code FROM store_meta',
        )
        .get(),
    ).toEqual({
      business_name: 'Aling Nena Store',
      trade_name: 'Nena',
      address: 'Purok 3, Synthetic City',
      branch_code: '00001',
      tin: null,
      rdo_code: null,
    });
    const entry = fx.lastAudit();
    expect(entry).toMatchObject({
      event: 'settings.changed',
      actor_user_id: fx.ownerId,
      target: 'business',
    });
    expect(detail(entry?.detail_json)).toEqual({
      before: {
        name: 'Fixture Store',
        tradeName: null,
        address: 'Synthetic address',
        tin: null,
        branchCode: null,
        rdoCode: null,
      },
      after: { ...business, tin: null, rdoCode: null },
    });
    expect(fx.runtime.meta().businessName).toBe('Aling Nena Store');
  });

  it('the owner edits the register', () => {
    const fx = realStore();
    const owner = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    expect(
      fx.w('settings.update', { register: { name: 'Front counter', number: 2 } }, owner),
    ).toMatchObject({
      status: 'ok',
    });
    expect(fx.db.prepare('SELECT name, number FROM register WHERE active = 1').get()).toEqual({
      name: 'Front counter',
      number: 2,
    });
    const entry = fx.lastAudit();
    expect(entry).toMatchObject({ event: 'register.updated', actor_user_id: fx.ownerId });
    expect(detail(entry?.detail_json)).toEqual({
      before: { name: 'Counter 1', number: 1 },
      after: { name: 'Front counter', number: 2 },
    });
  });

  it('owner and manager change the idle lock period; a cashier is refused and nothing changes', () => {
    const fx = realStore();
    const ids = fx.staff();
    const manager = fx.signIn(ids.manager, PASSWORDS.manager, 1);
    expect(fx.w('settings.update', { idleLockMinutes: 12 }, manager, 1)).toMatchObject({
      status: 'ok',
    });
    expect(fx.lastAudit()).toMatchObject({ event: 'settings.changed', target: 'idleLock' });
    expect(detail(fx.lastAudit()?.detail_json)).toEqual({
      before: { idleLockMinutes: 5 },
      after: { idleLockMinutes: 12 },
    });
    const cashier = fx.signIn(ids.cashier, PINS.cashier, 2);
    expect(fx.w('settings.update', { idleLockMinutes: 3 }, cashier, 2)).toMatchObject({
      error: { code: 'PERMISSION_DENIED' },
    });
    expect(fx.db.prepare('SELECT idle_lock_minutes FROM store_meta').get()).toEqual({
      idle_lock_minutes: 12,
    });
  });

  it('a manager changing the idle lock and the business together is refused as a whole', () => {
    const fx = realStore();
    const ids = fx.staff();
    const manager = fx.signIn(ids.manager, PASSWORDS.manager);
    const before = fx.snapshot();
    expect(
      fx.w(
        'settings.update',
        { idleLockMinutes: 9, business: { name: 'Other', address: 'Elsewhere' } },
        manager,
      ),
    ).toMatchObject({ error: { code: 'PERMISSION_DENIED' } });
    expect(fx.snapshot()).toBe(before);
  });

  it('a cashier with an approval id that does not exist is refused (overrides arrive with US3)', () => {
    const fx = realStore();
    const ids = fx.staff();
    const cashier = fx.signIn(ids.cashier, PINS.cashier);
    expect(
      fx.w(
        'settings.update',
        { idleLockMinutes: 9, approvalId: '019b0000-0000-7000-8000-0000000000ff' },
        cashier,
      ),
    ).toMatchObject({ error: { code: 'APPROVAL_INVALID' } });
    expect(fx.db.prepare('SELECT idle_lock_minutes FROM store_meta').get()).toEqual({
      idle_lock_minutes: 5,
    });
  });

  it('validates the business fields, the register and the idle period', () => {
    const fx = realStore();
    const owner = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    const before = fx.snapshot();
    for (const payload of [
      { business: { name: 'Store', address: 'Address', branchCode: '1234' } },
      { business: { name: 'Store', address: 'Address', branchCode: '1234a' } },
      { business: { name: 'Store', address: 'Address', tradeName: 'x'.repeat(121) } },
      { business: { name: ' ', address: 'Address' } },
      { register: { name: 'Counter', number: 0 } },
      { idleLockMinutes: 0 },
      { idleLockMinutes: 31 },
      { idleLockMinutes: 2.5 },
      {},
    ]) {
      expect(fx.w('settings.update', payload, owner)).toMatchObject({
        status: 'rejected',
        error: { code: 'VALIDATION' },
      });
    }
    expect(fx.snapshot()).toBe(before);
  });

  it('settings.get returns the current values to any signed-in user, and nothing before sign-in', () => {
    const fx = realStore();
    const ids = fx.staff();
    expect(fx.r('settings.get')).toMatchObject({ error: { code: 'NOT_SIGNED_IN' } });
    const cashier = fx.signIn(ids.cashier, PINS.cashier);
    expect(fx.r('settings.get', {}, cashier)).toEqual({
      status: 'ok',
      result: {
        business: {
          name: 'Fixture Store',
          tradeName: null,
          address: 'Synthetic address',
          tin: null,
          branchCode: null,
          rdoCode: null,
        },
        register: { name: 'Counter 1', number: 1 },
        idleLockMinutes: 5,
      },
    });
  });

  it('session.touch resets the idle timer', () => {
    const fx = realStore();
    const owner = fx.signIn(fx.ownerId, OWNER_PASSWORD);
    fx.clock.advance(4 * 60_000);
    fx.r('session.touch', {}, owner);
    fx.clock.advance(4 * 60_000);
    expect(fx.w('settings.update', { idleLockMinutes: 6 }, owner)).toMatchObject({ status: 'ok' });
  });
});
