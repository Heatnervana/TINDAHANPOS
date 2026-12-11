// S2/T018: opening and closing a shift (spec US2 FR-010–FR-012, AC-201–AC-205). Closing is a blind
// count: the counted cash is entered first; expected cash and the variance are shown after saving.
import { formatPeso, manilaBusinessTime } from '@tindahanpos/domain';
import { useRef, useState, type FormEvent } from 'react';
import { pesoInput } from '../../lib/money-input.ts';
import { errorText, Intent } from '../../lib/pos.ts';
import { Button, TextField } from '../../ui/controls.tsx';

export interface CurrentShift {
  shiftId: string;
  openedBy: string;
  openedByName: string;
  openedUtc: string;
  businessDate: string;
  float: number;
  mine: boolean;
}

export const sinceText = (utc: string) =>
  manilaBusinessTime(Date.parse(utc)).slice(0, 16).replace('T', ' ');

export function OpenShift({ onOpened }: { onOpened: () => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const intent = useRef(new Intent());
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const f = pesoInput(text, { label: 'the opening cash' });
    if (!f.ok) return setError(f.message);
    setBusy(true);
    const r = await intent.current.send('shift.open', { float: f.value });
    setBusy(false);
    if (!r.ok) return setError(errorText(r.error));
    onOpened();
  };
  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="flex max-w-md flex-col gap-3 rounded-well border border-ink p-4"
      aria-label="Open a shift"
      data-testid="open-shift"
    >
      <h2 className="font-display text-heading font-bold">Open a shift</h2>
      <p className="text-muted">Count the cash in the drawer before the first sale.</p>
      <TextField
        label="Opening cash (float)"
        autoFocus
        inputMode="decimal"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setError(undefined);
        }}
        error={error}
        data-testid="float"
      />
      <div>
        <Button type="submit" disabled={busy} data-testid="open-shift-submit">
          Open shift
        </Button>
      </div>
    </form>
  );
}

interface Closed {
  float: number;
  netCash: number;
  expected: number;
  counted: number;
  variance: number;
}

export function CloseShift({
  shift,
  onClosed,
  onCancel,
}: {
  shift: CurrentShift;
  onClosed: () => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [closed, setClosed] = useState<Closed | null>(null);
  const intent = useRef(new Intent());
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const c = pesoInput(text, { max: 1_000_000_000, label: 'the counted cash' });
    if (!c.ok) return setError(c.message);
    setBusy(true);
    const r = await intent.current.send<Closed>('shift.close', {
      shiftId: shift.shiftId,
      counted: c.value,
    });
    setBusy(false);
    if (!r.ok) return setError(errorText(r.error));
    setClosed(r.result);
  };
  if (closed)
    return (
      <section
        className="flex max-w-md flex-col gap-3 rounded-well border border-ink p-4"
        data-testid="shift-closed"
        aria-label="Shift closed"
      >
        <h2 className="font-display text-heading font-bold">Shift closed</h2>
        <dl className="grid grid-cols-2 gap-y-1 tabular-nums">
          <dt>Opening cash</dt>
          <dd className="text-right">{formatPeso(closed.float)}</dd>
          <dt>Net cash from sales</dt>
          <dd className="text-right">{formatPeso(closed.netCash)}</dd>
          <dt>Expected in the drawer</dt>
          <dd className="text-right" data-testid="expected">
            {formatPeso(closed.expected)}
          </dd>
          <dt>Counted</dt>
          <dd className="text-right">{formatPeso(closed.counted)}</dd>
          <dt className="font-semibold">
            {closed.variance < 0 ? 'Short' : closed.variance > 0 ? 'Over' : 'Difference'}
          </dt>
          <dd className="text-right font-bold" data-testid="variance">
            {formatPeso(closed.variance)}
          </dd>
        </dl>
        <div>
          <Button autoFocus onClick={onClosed}>
            Done
          </Button>
        </div>
      </section>
    );
  return (
    <form
      onSubmit={(e) => void submit(e)}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
      className="flex max-w-md flex-col gap-3 rounded-well border border-ink p-4"
      aria-label="Close the shift"
      data-testid="close-shift"
    >
      <h2 className="font-display text-heading font-bold">Close the shift</h2>
      <p className="text-muted">
        {shift.openedByName}&apos;s shift, open since {sinceText(shift.openedUtc)}. Count all the
        cash in the drawer and type the total. The expected amount is shown after you save the
        count.
      </p>
      <TextField
        label="Counted cash"
        autoFocus
        inputMode="decimal"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setError(undefined);
        }}
        error={error}
        data-testid="counted"
      />
      <div className="flex gap-2">
        <Button type="submit" disabled={busy} data-testid="close-shift-submit">
          Save the count and close
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
