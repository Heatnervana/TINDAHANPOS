// S2/T025, T033: the completed sale (spec FR-029, AC-315, US4). Shows the number, total, change and
// whether the receipt printed, with the receipt text; offers retry (a failed original) or reprint.
// "New sale" acknowledges the result, so a restart does not show it again.
import type { SaleView } from '@tindahanpos/contracts';
import { formatPeso } from '@tindahanpos/domain';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText, Intent, query, sendOnce } from '../../lib/pos.ts';
import { Button, Message } from '../../ui/controls.tsx';

export const PRINT_TEXT: Record<SaleView['printState'], string> = {
  pending: 'Waiting to print',
  printing: 'Printing…',
  printed: 'Receipt printed',
  failed: 'The receipt did not print',
  unknown: 'The receipt may not have printed',
};

export const saleNoText = (n: number) => String(n).padStart(6, '0');

export function ReceiptText({ lines }: { lines: string[] }) {
  return (
    <pre
      className="max-h-96 overflow-auto rounded-well border border-rule bg-paper p-3 font-mono text-label leading-tight text-ink"
      data-testid="receipt-preview"
      aria-label="Receipt"
    >
      {lines.join('\n')}
    </pre>
  );
}

/** Print state of a sale, asked again while it is still moving. */
export function usePrintState(saleId: string, initial: SaleView['printState']) {
  const [state, setState] = useState(initial);
  const [jobId, setJobId] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    const r = await query<Array<{ jobId: string; copy: string; state: SaleView['printState'] }>>(
      'print.jobs',
      { saleId },
    );
    if (!r.ok) return;
    const original = r.result.find((j) => j.copy === 'original');
    const latest = r.result.filter((j) => j.copy === 'reprint').at(-1) ?? original;
    if (original) setJobId(original.jobId);
    if (latest) setState(latest.state);
  }, [saleId]);
  useEffect(() => {
    if (state !== 'pending' && state !== 'printing') return;
    const t = setTimeout(() => void refresh(), 400);
    return () => clearTimeout(t);
  }, [state, refresh]);
  return { state, jobId, refresh, setState };
}

export function SaleResult({ sale, onDone }: { sale: SaleView; onDone: () => void }) {
  const { state, refresh, setState } = usePrintState(sale.saleId, sale.printState);
  const [lines, setLines] = useState<string[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const reprint = useRef(new Intent());
  const done = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void query<{ lines: string[] }>('receipt.preview', {
      saleId: sale.saleId,
      copy: 'original',
    }).then((r) => r.ok && setLines(r.result.lines));
    done.current?.focus();
  }, [sale.saleId]);

  const retry = async () => {
    const r = await sendOnce('print.retry', { jobId: sale.printJobId });
    if (!r.ok) return setMessage(errorText(r.error));
    setMessage(null);
    setState('pending');
  };
  const again = async () => {
    const r = await reprint.current.send('receipt.reprint', { saleId: sale.saleId });
    if (!r.ok) return setMessage(errorText(r.error));
    setMessage(null);
    setState('pending');
    void refresh();
  };
  const finish = async () => {
    const r = await sendOnce('sale.ackResult', { saleId: sale.saleId });
    if (!r.ok) return setMessage(errorText(r.error));
    onDone();
  };

  return (
    <section
      className="flex flex-col gap-4 rounded-well border border-ink p-4"
      aria-labelledby="sale-result-title"
      data-testid="sale-result"
    >
      <h2 id="sale-result-title" className="font-display text-heading font-bold text-ink">
        Sale {saleNoText(sale.saleNo)} was completed
      </h2>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-figure tabular-nums">
        <dt>Total</dt>
        <dd className="text-right font-semibold" data-testid="result-total">
          {formatPeso(sale.net)}
        </dd>
        {sale.ewallets.map((e) => (
          <div key={e.reference} className="contents">
            <dt>{e.kind === 'gcash' ? 'GCash' : 'Maya'}</dt>
            <dd className="text-right">{formatPeso(e.amount)}</dd>
          </div>
        ))}
        <dt>Cash received</dt>
        <dd className="text-right">{formatPeso(sale.cashReceived)}</dd>
        <dt className="font-semibold">Change</dt>
        <dd className="text-right font-bold" data-testid="result-change">
          {formatPeso(sale.change)}
        </dd>
      </dl>
      <p
        role="status"
        data-testid="print-state"
        data-state={state}
        className={
          state === 'failed' || state === 'unknown'
            ? 'rounded-control bg-warning-soft px-3 py-2 text-warning-soft-ink'
            : 'text-muted'
        }
      >
        {PRINT_TEXT[state]}
        {state === 'failed' && '. The sale is saved. Check the printer, then print again or go on.'}
        {state === 'unknown' &&
          '. The sale is saved. Check the paper; a new copy is marked REPRINT.'}
      </p>
      {message && <Message>{message}</Message>}
      <div className="flex flex-wrap gap-2">
        <Button ref={done} onClick={() => void finish()} data-testid="new-sale">
          New sale
        </Button>
        {state === 'failed' && (
          <Button variant="secondary" onClick={() => void retry()} data-testid="retry-print">
            Print again
          </Button>
        )}
        {(state === 'printed' || state === 'unknown') && (
          <Button variant="secondary" onClick={() => void again()} data-testid="reprint">
            Reprint
          </Button>
        )}
      </div>
      {lines && <ReceiptText lines={lines} />}
    </section>
  );
}
