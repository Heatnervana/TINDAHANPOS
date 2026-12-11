// T059 / US4: audit history. Filter by date (Asia/Manila), person and event; page through the entries
// in time order; arrow keys move between rows. Owners and managers can export to a file and check the
// history for changes made outside the app (AC-403, AC-404). A cashier sees one filter with a
// manager's approval (US3), for one minute.
import { manilaBusinessDate } from '@tindahanpos/domain';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  errorText,
  Intent,
  query,
  sendOnce,
  type SignedIn,
  type UserSummary,
} from '../../lib/pos.ts';
import { Button, Message, Screen, Status, TextField } from '../../ui/controls.tsx';
import { AskManager } from '../override/AskManager.tsx';
import { EVENT_TEXT } from './event-text.ts';

export interface AuditEntry {
  seq: number;
  atUtc: string;
  businessTime: string;
  clockAnomaly: boolean;
  actorUserId: string | null;
  actorName: string | null;
  approverUserId: string | null;
  approverName: string | null;
  event: string;
  target: string | null;
  reason: string | null;
  result: 'ok' | 'denied' | 'failed' | 'cancelled';
  detail: Record<string, unknown>;
}

interface Filter {
  from?: string;
  to?: string;
  userId?: string;
  events?: string[];
}

interface Form {
  fromDate: string;
  toDate: string;
  userId: string;
  event: string;
}

const DAY_MS = 86_400_000;
const RESULT_TEXT: Record<AuditEntry['result'], string> = {
  ok: 'Done',
  denied: 'Refused',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

/** Manila has no daylight saving: a business date starts at 00:00 +08:00. */
const manilaMidnightUtc = (date: string) => new Date(`${date}T00:00:00+08:00`).toISOString();

export function toFilter(form: Form): Filter {
  return {
    ...(form.fromDate ? { from: manilaMidnightUtc(form.fromDate) } : {}),
    ...(form.toDate
      ? { to: new Date(Date.parse(manilaMidnightUtc(form.toDate)) + DAY_MS).toISOString() }
      : {}),
    ...(form.userId ? { userId: form.userId } : {}),
    ...(form.event ? { events: [form.event] } : {}),
  };
}

interface Person {
  userId: string;
  displayName: string;
  active: boolean;
}

/** The filter in words, as the approving manager reads it ("from 2026-12-04 to 2026-12-10, …"). */
export function describeFilter(form: Form, people: Person[]): string {
  const days =
    form.fromDate && form.toDate
      ? `from ${form.fromDate} to ${form.toDate}`
      : form.fromDate
        ? `from ${form.fromDate} on`
        : form.toDate
          ? `up to ${form.toDate}`
          : 'all dates';
  const who = form.userId
    ? (people.find((p) => p.userId === form.userId)?.displayName ?? 'one person')
    : 'anyone';
  const what = form.event ? (EVENT_TEXT[form.event] ?? form.event) : 'anything';
  return `${days}; person: ${who}; what happened: ${what}`;
}

/** 2026-12-10T09:05:00.000+08:00 → 2026-12-10 09:05:00 */
export const shownTime = (businessTime: string) => businessTime.slice(0, 19).replace('T', ' ');

const fileStamp = (now: number) =>
  new Date(now + 8 * 3_600_000).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');

export function AuditScreen({
  me,
  onIntegrityChecked,
}: {
  me: SignedIn;
  /** The check result changes the owner warning in app.status. */
  onIntegrityChecked: () => void;
}) {
  const can = (p: string) => me.permissions.includes(p);
  const viewer = can('audit.view');
  // The last 7 Manila days, fixed when the screen opens.
  const [initial] = useState<Form>(() => ({
    fromDate: manilaBusinessDate(Date.now() - 6 * DAY_MS),
    toDate: manilaBusinessDate(Date.now()),
    userId: '',
    event: '',
  }));
  const today = initial.toDate;
  const [form, setForm] = useState<Form>(initial);
  const [users, setUsers] = useState<Person[]>([]);
  const [shown, setShown] = useState<{ filter: Filter; approvalId?: string } | null>(null);
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<{
    entries: AuditEntry[];
    nextPage?: number;
    key: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ filter: Filter; text: string } | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [exportIntent] = useState(() => new Intent());

  // Owners and managers can filter by anyone in the history, deactivated people too; a cashier
  // asking a manager picks from the active people (review 6/7).
  useEffect(() => {
    if (viewer) {
      void query<Person[]>('audit.people').then((r) => {
        if (r.ok) setUsers(r.result);
      });
    } else {
      void query<UserSummary[]>('auth.listUsers').then((r) => {
        if (r.ok) setUsers(r.result.map((u) => ({ ...u, active: true })));
      });
    }
  }, [viewer]);

  const loads = useRef(0);
  /** Loads one page. State changes only after the answer, so a later load wins. */
  async function load(view: { filter: Filter; approvalId?: string }, at: number) {
    const ticket = ++loads.current;
    const r = await query<{ entries: AuditEntry[]; nextPage?: number }>('audit.query', {
      ...view.filter,
      page: at,
      ...(view.approvalId ? { approvalId: view.approvalId } : {}),
    });
    if (ticket !== loads.current) return;
    setShown(view);
    setPage(at);
    if (r.ok) {
      setResult({ ...r.result, key: ticket });
      setError(null);
    } else {
      setResult(null);
      setError(errorText(r.error));
    }
  }

  // Owners and managers see the last 7 days at once.
  useEffect(() => {
    if (viewer) void load({ filter: toFilter(initial) }, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- first view only
  }, []);

  function apply(ev: FormEvent) {
    ev.preventDefault();
    // The error is tied to the "From" field (review a11y-7).
    if (form.fromDate && form.toDate && form.fromDate > form.toDate) {
      setDateError('The first day must not be after the last day.');
      return;
    }
    setDateError(null);
    setNote(null);
    const filter = toFilter(form);
    if (viewer) void load({ filter }, 0);
    else setAsking({ filter, text: describeFilter(form, users) });
  }

  async function exportFile() {
    setNote(null);
    const folder = await window.pos.pickFolder();
    if (!folder || !shown) return;
    setBusy(true);
    const destinationPath = `${folder.replace(/[\\/]+$/, '')}\\audit-${fileStamp(Date.now())}.csv`;
    const r = await exportIntent.send<{ path: string; count: number }>('audit.export', {
      filter: shown.filter,
      destinationPath,
    });
    setBusy(false);
    setNote(
      r.ok
        ? {
            ok: true,
            text: `Saved ${r.result.count} ${r.result.count === 1 ? 'entry' : 'entries'} to ${r.result.path}`,
          }
        : { ok: false, text: errorText(r.error) },
    );
  }

  async function check() {
    setNote(null);
    setBusy(true);
    const r = await sendOnce<{ ok: boolean; firstBadSeq?: number }>('audit.verifyChain');
    setBusy(false);
    if (!r.ok) setNote({ ok: false, text: errorText(r.error) });
    else if (r.result.ok)
      setNote({
        ok: true,
        text: 'No changes found: the audit history is as TindahanPOS wrote it.',
      });
    else
      setNote({
        ok: false,
        text: `Entry #${r.result.firstBadSeq} was changed or removed outside TindahanPOS. TindahanPOS still works. Keep this PC's data as it is and contact support.`,
      });
    onIntegrityChecked();
  }

  const field = (key: keyof Form) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) =>
      setForm((f) => ({ ...f, [key]: e.target.value })),
  });

  return (
    <Screen title="Audit history" wide>
      <form onSubmit={apply} aria-label="Filter" noValidate>
        {/* Locked while a manager is asked: the approval covers the filter shown to them. */}
        <fieldset
          disabled={asking !== null}
          className="grid grid-cols-2 gap-4 md:grid-cols-4"
          data-testid="audit-filter"
        >
          <TextField
            label="From (Manila date)"
            type="date"
            max={today}
            error={dateError ?? undefined}
            {...field('fromDate')}
          />
          <TextField label="To (Manila date)" type="date" max={today} {...field('toDate')} />
          <Select label="Person" {...field('userId')} testId="audit-user">
            <option value="">Anyone</option>
            {users.map((u) => (
              <option key={u.userId} value={u.userId}>
                {u.active ? u.displayName : `${u.displayName} (turned off)`}
              </option>
            ))}
          </Select>
          <Select label="What happened" {...field('event')} testId="audit-event">
            <option value="">Anything</option>
            {Object.entries(EVENT_TEXT).map(([code, text]) => (
              <option key={code} value={code}>
                {text}
              </option>
            ))}
          </Select>
          <div className="col-span-2 flex flex-wrap gap-3 md:col-span-4">
            <Button type="submit" data-testid="audit-show">
              {viewer ? 'Show' : 'Ask a manager to show'}
            </Button>
            {can('audit.export') && (
              <Button
                variant="secondary"
                onClick={() => void exportFile()}
                disabled={busy || !shown}
              >
                Export to a file…
              </Button>
            )}
            {viewer && (
              <Button
                variant="secondary"
                onClick={() => void check()}
                disabled={busy}
                data-testid="audit-check"
              >
                Check for changes
              </Button>
            )}
          </div>
        </fieldset>
      </form>

      {asking && (
        <AskManager
          operation="audit.query"
          target="audit"
          payload={{ ...asking.filter, page: 0 }}
          what={`Show the audit history: ${asking.text}`}
          requesterId={me.user.userId}
          onApproved={(approvalId) => {
            void load({ filter: asking.filter, approvalId }, 0);
            setAsking(null);
          }}
          onCancelled={() => setAsking(null)}
        />
      )}

      <Status text={note?.ok ? note.text : null} testId="audit-note" />
      {note && !note.ok && <Message>{note.text}</Message>}
      {/* What "Show" found, said once per answer (review a11y-5). */}
      <Status
        className="sr-only"
        text={
          result
            ? result.entries.length === 0
              ? 'Nothing was recorded for this filter.'
              : `${result.entries.length} ${result.entries.length === 1 ? 'entry' : 'entries'} shown, page ${page + 1}.`
            : null
        }
      />
      {error && <Message>{error}</Message>}
      {shown?.approvalId && (
        <p className="text-label text-muted">
          Shown with a manager&apos;s approval. It lasts one minute; ask again for another filter.
        </p>
      )}
      {result && shown && (
        <div className="flex flex-col gap-3">
          {/* A new page remounts the table (first row active again), not the paging buttons, so
              keyboard focus stays on the button that was pressed (review 6/7). */}
          <Entries key={result.key} entries={result.entries} />
          {result.entries.length > 0 && (
            <div className="flex items-center gap-3">
              <Button
                variant="secondary"
                disabled={page === 0}
                onClick={() => void load(shown, page - 1)}
              >
                Earlier entries
              </Button>
              <span className="text-label text-muted tabular-nums">Page {page + 1}</span>
              <Button
                variant="secondary"
                disabled={result.nextPage === undefined}
                onClick={() => void load(shown, page + 1)}
              >
                Later entries
              </Button>
            </div>
          )}
        </div>
      )}
    </Screen>
  );
}

function Select({
  label,
  testId,
  children,
  ...select
}: {
  label: string;
  testId: string;
  value: string;
  onChange: (e: { target: { value: string } }) => void;
  children: React.ReactNode;
}) {
  const id = `${testId}-select`;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-label text-muted">
        {label}
      </label>
      <select
        id={id}
        data-testid={testId}
        className="h-10 rounded-control border border-field bg-paper px-3 text-ink"
        {...select}
      >
        {children}
      </select>
    </div>
  );
}

function Entries({ entries }: { entries: AuditEntry[] }) {
  // A new page remounts this (key), so the first row is active again.
  const [active, setActive] = useState(0);
  const rows = useRef<Array<HTMLTableRowElement | null>>([]);

  function move(ev: KeyboardEvent, index: number) {
    const last = entries.length - 1;
    const next =
      ev.key === 'ArrowDown'
        ? Math.min(index + 1, last)
        : ev.key === 'ArrowUp'
          ? Math.max(index - 1, 0)
          : ev.key === 'Home'
            ? 0
            : ev.key === 'End'
              ? last
              : null;
    if (next === null) return;
    ev.preventDefault();
    setActive(next);
    rows.current[next]?.focus();
  }

  if (entries.length === 0) {
    return <p data-testid="audit-empty">Nothing was recorded for this filter.</p>;
  }
  return (
    <table className="w-full border-collapse text-left text-label" data-testid="audit-table">
      <caption className="sr-only">Audit entries, oldest first</caption>
      <thead className="border-b border-ink">
        <tr>
          <th scope="col" className="py-2 pr-3 text-right">
            #
          </th>
          <th scope="col" className="py-2 pr-3">
            Time (Manila)
          </th>
          <th scope="col" className="py-2 pr-3">
            Who
          </th>
          <th scope="col" className="py-2 pr-3">
            What happened
          </th>
          <th scope="col" className="py-2 pr-3">
            Approved by
          </th>
          <th scope="col" className="py-2 pr-3">
            Reason
          </th>
          <th scope="col" className="py-2">
            Result
          </th>
        </tr>
      </thead>
      <tbody>
        {entries.map((e, i) => (
          <tr
            key={e.seq}
            ref={(el) => {
              rows.current[i] = el;
            }}
            tabIndex={i === active ? 0 : -1}
            onKeyDown={(ev) => move(ev, i)}
            onFocus={() => setActive(i)}
            className="border-b border-rule align-top focus:bg-accent-soft focus:outline-none"
            data-testid="audit-row"
          >
            <td className="py-2 pr-3 text-right tabular-nums">{e.seq}</td>
            <td className="py-2 pr-3 whitespace-nowrap tabular-nums">
              {shownTime(e.businessTime)}
              {e.clockAnomaly && (
                <span className="block text-warning-soft-ink">PC clock changed</span>
              )}
            </td>
            <td className="py-2 pr-3">
              {e.actorName ?? (e.actorUserId ? 'Unknown person' : 'TindahanPOS')}
            </td>
            <td className="py-2 pr-3">
              {EVENT_TEXT[e.event] ?? e.event}
              {e.target && <span className="block text-muted">{e.target}</span>}
            </td>
            <td className="py-2 pr-3">{e.approverName ?? ''}</td>
            <td className="py-2 pr-3">{e.reason ?? ''}</td>
            <td className="py-2">{RESULT_TEXT[e.result]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
