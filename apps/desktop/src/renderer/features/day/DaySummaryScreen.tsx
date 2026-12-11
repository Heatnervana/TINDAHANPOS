// S2/T041: the day summary (spec US6 FR-050, AC-601–AC-605) for a Manila business date, with the
// shifts that opened that day. Figures are the service's sums of stored sales.
import { formatPeso, manilaBusinessDate, manilaBusinessTime } from '@tindahanpos/domain';
import { useEffect, useState } from 'react';
import { errorText, query } from '../../lib/pos.ts';
import { Message, TextField } from '../../ui/controls.tsx';

interface Summary {
  businessDate: string;
  training: boolean;
  vatStore: boolean;
  count: number;
  gross: number;
  vatRemoved: number;
  discount: number;
  net: number;
  cashReceived: number;
  change: number;
  netCash: number;
  gcash: number;
  maya: number;
  vatIncluded: number;
  vatExemptSales: number;
  shifts: Array<{
    shiftId: string;
    userName: string;
    openedUtc: string;
    closedUtc: string | null;
    float: number;
    netCash: number;
    expected: number | null;
    counted: number | null;
    variance: number | null;
    continuesPastMidnight: boolean;
  }>;
}

const time = (utc: string) => manilaBusinessTime(Date.parse(utc)).slice(0, 16).replace('T', ' ');

export function DaySummaryScreen() {
  const [date, setDate] = useState(() => manilaBusinessDate(Date.now()));
  const [summary, setSummary] = useState<Summary | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    let live = true;
    void query<Summary>('day.summary', { businessDate: date }).then((r) => {
      if (!live) return;
      if (!r.ok) {
        setSummary(null);
        return setMessage(errorText(r.error));
      }
      setMessage(null);
      setSummary(r.result);
    });
    return () => {
      live = false;
    };
  }, [date]);

  const row = (label: string, value: number, testId?: string, strong = false) => (
    <div className="contents">
      <dt className={strong ? 'font-semibold' : ''}>{label}</dt>
      <dd className={`text-right tabular-nums ${strong ? 'font-bold' : ''}`} data-testid={testId}>
        {formatPeso(value)}
      </dd>
    </div>
  );

  return (
    <main className="flex flex-1 justify-center overflow-y-auto px-6 py-8">
      <section className="flex w-full max-w-3xl flex-col gap-5" aria-labelledby="screen-title">
        <h1 id="screen-title" className="font-display text-heading font-bold">
          Day summary{summary?.training ? ' · TRAINING' : ''}
        </h1>
        <TextField
          label="Business date (Manila)"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="max-w-xs"
          data-testid="day-date"
        />
        {message && <Message>{message}</Message>}
        {summary && (
          <>
            <p data-testid="day-count">
              {summary.count} {summary.count === 1 ? 'sale' : 'sales'} on {summary.businessDate}
            </p>
            <dl className="grid max-w-md grid-cols-2 gap-y-1">
              {row('Gross', summary.gross, 'day-gross')}
              {summary.vatStore && row('VAT removed', summary.vatRemoved)}
              {row('Senior/PWD discounts', summary.discount, 'day-discount')}
              {row('Net sales', summary.net, 'day-net', true)}
              <div className="col-span-2 my-1 border-t border-rule" />
              {row('Cash received', summary.cashReceived)}
              {row('Change given', summary.change)}
              {row('Net cash', summary.netCash, 'day-net-cash', true)}
              {row('GCash (recorded)', summary.gcash, 'day-gcash')}
              {row('Maya (recorded)', summary.maya, 'day-maya')}
              {summary.vatStore && (
                <>
                  <div className="col-span-2 my-1 border-t border-rule" />
                  {row('VAT included (unvalidated)', summary.vatIncluded)}
                  {row('VAT-exempt sales (unvalidated)', summary.vatExemptSales)}
                </>
              )}
            </dl>
            <h2 className="font-semibold">Shifts opened this day</h2>
            {summary.shifts.length === 0 ? (
              <p className="text-muted">No shift opened on this date.</p>
            ) : (
              <table className="w-full border-collapse" data-testid="day-shifts">
                <thead>
                  <tr className="border-b border-rule text-left text-label text-muted">
                    <th className="py-2 font-normal">Person</th>
                    <th className="py-2 font-normal">Open – close</th>
                    <th className="py-2 text-right font-normal">Float</th>
                    <th className="py-2 text-right font-normal">Net cash</th>
                    <th className="py-2 text-right font-normal">Expected</th>
                    <th className="py-2 text-right font-normal">Counted</th>
                    <th className="py-2 text-right font-normal">Difference</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.shifts.map((s) => (
                    <tr key={s.shiftId} className="border-b border-rule-2">
                      <td className="py-2">{s.userName}</td>
                      <td className="py-2 tabular-nums">
                        {time(s.openedUtc)} – {s.closedUtc ? time(s.closedUtc) : 'open'}
                        {s.continuesPastMidnight && (
                          <div className="text-label text-muted">continues past midnight</div>
                        )}
                      </td>
                      <td className="py-2 text-right tabular-nums">{formatPeso(s.float)}</td>
                      <td className="py-2 text-right tabular-nums">{formatPeso(s.netCash)}</td>
                      <td className="py-2 text-right tabular-nums">
                        {s.expected === null ? '—' : formatPeso(s.expected)}
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {s.counted === null ? '—' : formatPeso(s.counted)}
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {s.variance === null ? '—' : formatPeso(s.variance)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </section>
    </main>
  );
}
