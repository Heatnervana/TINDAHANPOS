// S2 review: what the till does after it sends a sale (FR-023a, FR-029, AC-309). A lost answer locks
// the till until the very same request is sent again; only a final refusal frees the cart.
import type { CommandError } from '@tindahanpos/contracts';
import { describe, expect, it } from 'vitest';
import { afterCompletion } from './completion.ts';

const refused = (code: string, retryable: boolean, details?: Record<string, unknown>) => ({
  ok: false as const,
  error: {
    code: code as CommandError['code'],
    message: code,
    retryable,
    ...(details ? { details } : {}),
  } as CommandError,
});

describe('after a completion is sent', () => {
  it('a saved sale is shown', () => {
    expect(afterCompletion({ ok: true, result: { saleId: 's1' } })).toEqual({
      kind: 'done',
      saleId: 's1',
    });
  });

  it('no answer (timeout, service restarting) locks the till: the sale may be saved', () => {
    for (const code of ['SERVICE_UNAVAILABLE', 'STORE_BUSY'])
      expect(afterCompletion(refused(code, true))).toEqual({ kind: 'unsure' });
  });

  it('a changed price goes back to the cart with the new prices', () => {
    const lines = [{ index: 0, productId: 'p', unitPrice: 1800 }];
    expect(afterCompletion(refused('PRICE_CHANGED', false, { lines }))).toMatchObject({
      kind: 'reprice',
      lines,
    });
  });

  it('a shift or product problem goes back to the cart and reloads; anything else stays in payment', () => {
    for (const code of ['NO_OPEN_SHIFT', 'SHIFT_NOT_YOURS', 'SHIFT_CHANGED', 'PRODUCT_INACTIVE'])
      expect(afterCompletion(refused(code, false)).kind).toBe('reload');
    expect(afterCompletion(refused('PAYMENT_SHORT', false)).kind).toBe('payError');
    expect(afterCompletion(refused('TOTAL_CHANGED', false)).kind).toBe('payError');
  });
});
