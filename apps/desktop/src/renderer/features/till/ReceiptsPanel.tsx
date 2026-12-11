// S2/T033: today's receipts (spec US4 AC-402–AC-404): each sale with its print state, the receipt
// text, print again (a failed original) and reprint. Cashiers see their own sales only (the service
// decides).
import { formatPeso, manilaBusinessDate, manilaBusinessTime } from '@tindahanpos/domain';
import type { SaleView } from '@tindahanpos/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText, Intent, query, sendOnce } from '../../lib/pos.ts';
import { Button, Message } from '../../ui/controls.tsx';
import { PRINT_TEXT, ReceiptText, saleNoText } from './SaleResult.tsx';

interface Row {
  saleId: string;
  saleNo: number;
  completedUtc: string;
  net: number;
  userName: string;
  printState: SaleView['printState'];
}

interface Job {
  jobId: string;
  saleId: string;
  copy: 'original' | 'reprint';
  state: SaleView['printState'];
}

export function ReceiptsPanel({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [open, setOpen] = useState<{ saleId: string; lines: string[] } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const intents = useRef(new Map<string, Intent>());

  const load = useCallback(
    () =>
      void Promise.all([
        query<{ sales: Row[] }>('sale.list', { businessDate: manilaBusinessDate(Date.now()) }),
        query<Job[]>('print.jobs', {}),
      ]).then(([s, j]) => {
        if (!s.ok) return setMessage(errorText(s.error));
        setRows(s.result.sales);
        if (j.ok) setJobs(j.result);
      }),
    [],
  );
  useEffect(load, [load]);

  const show = async (saleId: string) => {
    const r = await query<{ lines: string[] }>('receipt.preview', { saleId, copy: 'original' });
    if (!r.ok) return setMessage(errorText(r.error));
    setOpen({ saleId, lines: r.result.lines });
  };
  const retry = async (jobId: string) => {
    const r = await sendOnce('print.retry', { jobId });
    setMessage(r.ok ? null : errorText(r.error));
    setTimeout(() => void load(), 500);
  };
  const reprint = async (saleId: string) => {
    let intent = intents.current.get(saleId);
    if (!intent) intents.current.set(saleId, (intent = new Intent()));
    const r = await intent.send('receipt.reprint', { saleId });
    // Kept while the answer is unknown, so a second press is the same reprint (one copy).
    if (r.ok || !r.error.retryable) intents.current.delete(saleId);
    setMessage(r.ok ? null : errorText(r.error));
    setTimeout(() => void load(), 500);
  };

  return (
    <section
      className="flex flex-col gap-3"
      aria-labelledby="receipts-title"
      data-testid="receipts"
    >
      <div className="flex items-center justify-between">
        <h2 id="receipts-title" className="font-display text-heading font-bold">
          Today&apos;s receipts
        </h2>
        <Button variant="secondary" onClick={onClose}>
          Back to the till
        </Button>
      </div>
      {message && <Message>{message}</Message>}
      {rows === null ? (
        <p className="text-muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-muted">No sales yet today.</p>
      ) : (
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-rule text-left text-label text-muted">
              <th className="py-2 font-normal">Sale</th>
              <th className="py-2 font-normal">Time</th>
              <th className="py-2 font-normal">Cashier</th>
              <th className="py-2 text-right font-normal">Total</th>
              <th className="py-2 font-normal">Receipt</th>
              <th className="py-2">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const failed = jobs.find(
                (j) => j.saleId === s.saleId && j.copy === 'original' && j.state === 'failed',
              );
              return (
                <tr key={s.saleId} className="border-b border-rule-2" data-testid="receipt-row">
                  <td className="py-2 tabular-nums">{saleNoText(s.saleNo)}</td>
                  <td className="py-2 tabular-nums">
                    {manilaBusinessTime(Date.parse(s.completedUtc)).slice(11, 16)}
                  </td>
                  <td className="py-2">{s.userName}</td>
                  <td className="py-2 text-right tabular-nums">{formatPeso(s.net)}</td>
                  <td className="py-2">{PRINT_TEXT[s.printState]}</td>
                  <td className="flex justify-end gap-2 py-2">
                    <Button variant="secondary" onClick={() => void show(s.saleId)}>
                      View
                    </Button>
                    {failed ? (
                      <Button variant="secondary" onClick={() => void retry(failed.jobId)}>
                        Print again
                      </Button>
                    ) : (
                      <Button
                        variant="secondary"
                        onClick={() => void reprint(s.saleId)}
                        data-testid="reprint-row"
                      >
                        Reprint
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {open && <ReceiptText lines={open.lines} />}
    </section>
  );
}
