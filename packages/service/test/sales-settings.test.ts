// S2/T011: sales and printer settings (spec FR-040, AC-505, FR-032; data-model.md sales_settings).
import { describe, expect, it } from 'vitest';
import { salesStore } from './catalog-fixture.ts';

describe('sales.getSettings / sales.updateSettings', () => {
  it('everyone signed in reads the defaults', () => {
    const s = salesStore();
    for (const who of ['owner', 'manager', 'cashier'] as const)
      expect(s.as(who).r('sales.getSettings')).toMatchObject({
        status: 'ok',
        result: {
          taxStatus: 'non_vat',
          vatRate: 1200,
          scpwdRate: 2000,
          scpwdVatRemoval: true,
          printerKind: 'preview',
          printerName: null,
          paperWidth: 48,
        },
      });
  });

  it('the owner changes tax and discount settings, audited with before and after', () => {
    const s = salesStore();
    const res = s.as('owner').w('sales.updateSettings', {
      taxStatus: 'vat',
      scpwdRate: 2500,
    });
    expect(res).toMatchObject({ status: 'ok' });
    expect(s.as('owner').r('sales.getSettings').result).toMatchObject({
      taxStatus: 'vat',
      scpwdRate: 2500,
    });
    const a = s.fx.lastAudit()!;
    expect(a).toMatchObject({ event: 'settings.changed', result: 'ok', target: 'sales' });
    expect(JSON.parse(a.detail_json)).toEqual({
      before: { taxStatus: 'non_vat', scpwdRate: 2000 },
      after: { taxStatus: 'vat', scpwdRate: 2500 },
    });
  });

  it('a manager sets the printer and width but not tax or discount (refused and audited)', () => {
    const s = salesStore();
    expect(
      s.as('manager').w('sales.updateSettings', {
        printerKind: 'windows',
        printerName: 'Test Receipt Printer',
        paperWidth: 32,
      }),
    ).toMatchObject({ status: 'ok' });
    const before = s.as('owner').r('sales.getSettings').result;
    const denied = s.as('manager').w('sales.updateSettings', { vatRate: 1000, paperWidth: 48 });
    expect(denied).toMatchObject({ status: 'rejected', error: { code: 'PERMISSION_DENIED' } });
    expect(s.as('owner').r('sales.getSettings').result).toEqual(before);
    expect(s.fx.lastAudit()).toMatchObject({ event: 'permission.denied', result: 'denied' });
  });

  it('a cashier changes nothing', () => {
    const s = salesStore();
    for (const payload of [{ paperWidth: 32 }, { scpwdRate: 0 }])
      expect(s.as('cashier').w('sales.updateSettings', payload)).toMatchObject({
        status: 'rejected',
        error: { code: 'PERMISSION_DENIED' },
      });
  });

  it('refuses a Windows printer without a name, and out-of-range values', () => {
    const s = salesStore();
    expect(s.as('owner').w('sales.updateSettings', { printerKind: 'windows' })).toMatchObject({
      status: 'rejected',
      error: { code: 'VALIDATION' },
    });
    for (const payload of [{ vatRate: 0 }, { scpwdRate: 10001 }, { paperWidth: 40 }, {}])
      expect(
        s.as('owner').w('sales.updateSettings', payload),
        JSON.stringify(payload),
      ).toMatchObject({ status: 'rejected', error: { code: 'VALIDATION' } });
  });

  it('a same-opId retry changes nothing again', () => {
    const s = salesStore();
    const opId = '01937a00-0000-7000-8000-00000000a001';
    const first = s.as('owner').op(opId, 'sales.updateSettings', { scpwdRate: 1500 });
    const audits = s.fx.audit().length;
    expect(s.as('owner').op(opId, 'sales.updateSettings', { scpwdRate: 1500 })).toEqual(first);
    expect(s.fx.audit()).toHaveLength(audits);
  });
});
