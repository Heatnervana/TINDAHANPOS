// S2 review: the payments the payment dialog sends (FR-022). A ₱0.00 sale takes no payment.
import { settlePayments } from '@tindahanpos/domain';
import { describe, expect, it } from 'vitest';
import { buildPayments } from './payments.ts';

describe('payments from the dialog', () => {
  it('a ₱0.00 sale (a 100% discount) sends no payment, and settles', () => {
    for (const cash of ['', '0', '0.00']) {
      const built = buildPayments(0, cash, []);
      expect(built).toEqual({ ok: true, payments: [] });
      expect(built.ok && settlePayments(0, built.payments).ok).toBe(true);
    }
  });

  it('cash and e-wallets as typed; a missing reference or amount is refused', () => {
    expect(
      buildPayments(24900, '200', [{ kind: 'gcash', amount: '100', reference: 'GC1234567' }]),
    ).toEqual({
      ok: true,
      payments: [
        { kind: 'gcash', amount: 10000, reference: 'GC1234567' },
        { kind: 'cash', received: 20000 },
      ],
    });
    expect(buildPayments(24900, '', [{ kind: 'maya', amount: '100', reference: 'x' }]).ok).toBe(
      false,
    );
    expect(buildPayments(24900, '', []).ok).toBe(false);
  });
});
