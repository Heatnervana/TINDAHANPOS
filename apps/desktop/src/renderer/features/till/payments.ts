// S2: the payments the payment dialog sends, from what the cashier typed (FR-022). Pure, so it is
// tested without a window. Amounts are parsed into integer centavos (ADR-0002).
import { parsePeso, type PaymentInput } from '@tindahanpos/domain';
import { pesoInput } from '../../lib/money-input.ts';

export interface EwalletRow {
  kind: 'gcash' | 'maya';
  amount: string;
  reference: string;
}

export function buildPayments(
  net: number,
  cash: string,
  ewallets: readonly EwalletRow[],
): { ok: true; payments: PaymentInput[] } | { ok: false; message: string } {
  // A ₱0.00 sale takes no payment (FR-022): nothing typed, or a cash amount of 0, sends none.
  if (net === 0 && ewallets.length === 0 && (cash.trim() === '' || parsePeso(cash) === 0))
    return { ok: true, payments: [] };
  const payments: PaymentInput[] = [];
  for (const [i, e] of ewallets.entries()) {
    const amount = pesoInput(e.amount, {
      min: 1,
      label: `the ${e.kind === 'gcash' ? 'GCash' : 'Maya'} amount`,
    });
    if (!amount.ok) return amount;
    if (!/^[0-9A-Za-z]{6,30}$/.test(e.reference.trim()))
      return { ok: false, message: `Payment ${i + 1}: the reference is 6–30 letters or digits.` };
    payments.push({ kind: e.kind, amount: amount.value, reference: e.reference.trim() });
  }
  if (cash.trim() !== '' || ewallets.length === 0) {
    const received = pesoInput(cash, { label: 'the cash received' });
    if (!received.ok) return received;
    payments.push({ kind: 'cash', received: received.value });
  }
  return { ok: true, payments };
}
