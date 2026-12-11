// S2 review: what the till does after it sends a sale (FR-023a, FR-029, AC-309). Pure, so it is
// tested without a window. A retryable answer means the outcome is not known: the sale may be saved,
// so the till locks and only the very same request (same opId) may go again.
import type { Outcome } from '../../lib/pos.ts';
import { errorText } from '../../lib/pos.ts';

export type AfterCompletion =
  | { kind: 'done'; saleId: string }
  | { kind: 'unsure' }
  | { kind: 'reprice'; lines: Array<{ index: number; unitPrice: number }>; message: string }
  | { kind: 'reload'; message: string }
  | { kind: 'payError'; message: string };

const BACK_TO_CART = ['NO_OPEN_SHIFT', 'SHIFT_NOT_YOURS', 'SHIFT_CHANGED', 'PRODUCT_INACTIVE'];

export function afterCompletion(r: Outcome<{ saleId: string }>): AfterCompletion {
  if (r.ok) return { kind: 'done', saleId: r.result.saleId };
  if (r.error.retryable) return { kind: 'unsure' };
  if (r.error.code === 'PRICE_CHANGED')
    return {
      kind: 'reprice',
      lines: (r.error.details?.['lines'] ?? []) as Array<{ index: number; unitPrice: number }>,
      message: errorText(r.error),
    };
  if (BACK_TO_CART.includes(r.error.code)) return { kind: 'reload', message: errorText(r.error) };
  return { kind: 'payError', message: errorText(r.error) };
}
