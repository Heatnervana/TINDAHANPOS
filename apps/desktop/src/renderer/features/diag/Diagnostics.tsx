// T069 / US8: "About & diagnostics" (FR-050–FR-052, AC-801, AC-802). Shown in Settings to owners
// and managers, and on the store-problem screen to anyone at the PC (no sign-in exists there).
import { useEffect, useState } from 'react';
import { manilaBusinessTime } from '@tindahanpos/domain';
import { errorText, Intent, query } from '../../lib/pos.ts';
import { Button, Message } from '../../ui/controls.tsx';
import { sizeText } from '../settings/size-text.ts';

export interface DiagSummary {
  appVersion: string;
  buildId: string;
  schemaVersion: number | null;
  storeId: string | null;
  dataLocation: string;
  freeBytes: number;
  lastIntegrityCheckUtc: string | null;
  lastBackupUtc: string | null;
}

/** "2026-12-11 14:03" in Manila time, or the text for never. */
export function whenText(utc: string | null, never: string): string {
  if (!utc) return never;
  const ms = Date.parse(utc);
  return Number.isNaN(ms) ? never : manilaBusinessTime(ms).slice(0, 16).replace('T', ' ');
}

/** `storeOpen` false (recovery mode): the store was not read, so its history is not known. */
export function summaryRows(
  s: DiagSummary,
  storeOpen = true,
): Array<[label: string, value: string, testId: string]> {
  const unread = 'Not known: the store is not open';
  return [
    ['App version', s.appVersion, 'diag-app-version'],
    ['Build', s.buildId, 'diag-build-id'],
    [
      'Data version',
      s.schemaVersion === null ? 'Not known' : String(s.schemaVersion),
      'diag-schema',
    ],
    ['Store ID', s.storeId ?? (storeOpen ? 'No store yet' : 'Not known'), 'diag-store-id'],
    ['Data folder', s.dataLocation, 'diag-data-location'],
    ['Free space', sizeText(s.freeBytes), 'diag-free'],
    [
      'Last data check',
      whenText(s.lastIntegrityCheckUtc, storeOpen ? 'Not yet' : unread),
      'diag-last-check',
    ],
    ['Last backup', whenText(s.lastBackupUtc, storeOpen ? 'Never' : unread), 'diag-last-backup'],
  ];
}

export function Diagnostics({ storeOpen = true }: { storeOpen?: boolean }) {
  const [summary, setSummary] = useState<DiagSummary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [intent] = useState(() => new Intent());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    void query<DiagSummary>('diag.summary').then((r) => {
      if (!live) return;
      if (r.ok) setSummary(r.result);
      else setLoadError(errorText(r.error));
    });
    return () => {
      live = false;
    };
  }, []);

  async function exportBundle() {
    setMessage(null);
    const folder = await window.pos.pickFolder();
    if (!folder) return;
    setBusy(true);
    const r = await intent.send<{ path: string }>('diag.exportBundle', { destinationDir: folder });
    setBusy(false);
    setMessage(
      r.ok
        ? { ok: true, text: `Support file saved: ${r.result.path}` }
        : { ok: false, text: errorText(r.error) },
    );
  }

  return (
    <div className="flex flex-col gap-4" data-testid="diagnostics">
      {loadError && <Message>{loadError}</Message>}
      {!summary && !loadError && <div className="h-28 rounded-well bg-paper-2" aria-busy="true" />}
      {summary && (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1">
          {summaryRows(summary, storeOpen).map(([label, value, testId]) => (
            <div key={testId} className="contents">
              <dt className="text-muted">{label}</dt>
              <dd className="break-all tabular-nums" data-testid={testId}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <p>
        A support file helps your support person find a problem. It holds versions, recent logs and
        check results. It never holds passwords, PINs, recovery codes or sales.
      </p>
      {busy && (
        <p role="status" aria-busy="true">
          Saving the support file…
        </p>
      )}
      {message &&
        (message.ok ? (
          <p role="status" data-testid="diag-result">
            {message.text}
          </p>
        ) : (
          <Message>{message.text}</Message>
        ))}
      <div>
        <Button disabled={busy} onClick={() => void exportBundle()} data-testid="diag-export">
          {busy ? 'Saving…' : 'Save a support file…'}
        </Button>
      </div>
    </div>
  );
}
