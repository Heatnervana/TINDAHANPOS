// S2/T025: payment (spec FR-022, AC-305–AC-307). Cash received and any GCash or Maya payments with
// their reference; e-wallets are recorded only (no provider connection). The change is shown before
// the cashier confirms, and the confirmed total and change are sent with the sale (FR-023).
import {
  formatAmount,
  formatPeso,
  roundUpTo,
  settlePayments,
  type PaymentInput,
  type Settlement,
} from '@tindahanpos/domain';
import { useState, type FormEvent } from 'react';
import { Button, Message, TextField } from '../../ui/controls.tsx';
import { buildPayments, type EwalletRow } from './payments.ts';

export function PaymentDialog({
  net,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  net: number;
  busy: boolean;
  error: string | null;
  onConfirm: (payments: PaymentInput[], settlement: Settlement) => void;
  onCancel: () => void;
}) {
  const [cash, setCash] = useState('');
  const [ewallets, setEwallets] = useState<EwalletRow[]>([]);
  const [problem, setProblem] = useState<string | null>(null);

  const built = buildPayments(net, cash, ewallets);
  const settled = built.ok ? settlePayments(net, built.payments) : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!built.ok) return setProblem(built.message);
    if (!settled || !settled.ok) return setProblem(settled ? settled.why : 'Check the payment.');
    setProblem(null);
    onConfirm(built.payments, settled.settlement);
  };

  const quick = [net, roundUpTo(net, 10000), roundUpTo(net, 50000), 100000]
    .filter((v, i, a) => v >= net && v > 0 && a.indexOf(v) === i)
    .slice(0, 4);

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => e.key === 'Escape' && !busy && onCancel()}
      className="flex flex-col gap-3 rounded-well border border-ink bg-paper-2 p-4"
      aria-label="Payment"
      data-testid="payment-dialog"
    >
      <h2 className="flex justify-between font-semibold text-ink">
        <span>Total due</span>
        <span className="text-figure tabular-nums" data-testid="pay-total">
          {formatPeso(net)}
        </span>
      </h2>
      <TextField
        label="Cash received"
        autoFocus
        inputMode="decimal"
        value={cash}
        onChange={(e) => setCash(e.target.value)}
        data-testid="cash-received"
      />
      {quick.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="Quick cash amounts">
          {quick.map((v) => (
            <Button key={v} variant="secondary" onClick={() => setCash(formatAmount(v))}>
              {formatPeso(v)}
            </Button>
          ))}
        </div>
      )}
      {ewallets.map((e, i) => (
        <fieldset key={i} className="flex flex-wrap items-end gap-2 border-t border-rule pt-2">
          <legend className="text-label text-muted">
            {e.kind === 'gcash' ? 'GCash' : 'Maya'} payment (recorded only)
          </legend>
          <TextField
            label="Amount"
            inputMode="decimal"
            value={e.amount}
            onChange={(ev) =>
              setEwallets((rows) =>
                rows.map((r, j) => (j === i ? { ...r, amount: ev.target.value } : r)),
              )
            }
            data-testid={`ewallet-amount-${i}`}
          />
          <TextField
            label="Reference number"
            value={e.reference}
            onChange={(ev) =>
              setEwallets((rows) =>
                rows.map((r, j) => (j === i ? { ...r, reference: ev.target.value } : r)),
              )
            }
            data-testid={`ewallet-ref-${i}`}
          />
          <Button
            variant="secondary"
            onClick={() => setEwallets((rows) => rows.filter((_, j) => j !== i))}
          >
            Remove
          </Button>
        </fieldset>
      ))}
      <div className="flex gap-2">
        <Button
          variant="secondary"
          onClick={() => setEwallets((r) => [...r, { kind: 'gcash', amount: '', reference: '' }])}
          data-testid="add-gcash"
        >
          Add GCash
        </Button>
        <Button
          variant="secondary"
          onClick={() => setEwallets((r) => [...r, { kind: 'maya', amount: '', reference: '' }])}
          data-testid="add-maya"
        >
          Add Maya
        </Button>
      </div>
      <p className="flex justify-between text-figure" role="status">
        <span>Change</span>
        <span className="font-semibold tabular-nums" data-testid="change">
          {settled?.ok ? formatPeso(settled.settlement.change) : '—'}
        </span>
      </p>
      {settled && !settled.ok && cash.trim() !== '' && (
        <p className="text-label text-muted">{settled.why}</p>
      )}
      {(problem ?? error) && <Message>{problem ?? error}</Message>}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy} data-testid="complete-sale">
          {busy ? 'Saving…' : 'Complete sale'}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>
          Back to cart
        </Button>
      </div>
    </form>
  );
}
