// T050: what the owner sees when the store is not opened (recovery, refused, upgradeFailed; spec
// US6, AC-602–AC-604). Each screen says what happened, that the data was not changed (only where
// that is true: not after an app fault), where the files are, and what to do next. Restoring a
// backup is US5; until then the next step is support.
import type { ReactNode } from 'react';
import type { AppStatus, StartProblem } from '../../lib/pos.ts';
import { Screen } from '../../ui/controls.tsx';
import { Diagnostics } from '../diag/Diagnostics.tsx';

const MB = 1024 * 1024;

type ProblemMode = 'recovery' | 'refused' | 'upgradeFailed';

const TITLE: Record<ProblemMode, string> = {
  recovery: 'TindahanPOS cannot open the store',
  refused: 'This store needs a newer TindahanPOS',
  upgradeFailed: 'The update could not be finished',
};

interface Explained {
  what: ReactNode;
  next: ReactNode[];
}

const SUPPORT = 'If this keeps happening, call your support person and show them this screen.';

function explain(p: StartProblem | undefined, status: AppStatus): Explained {
  const from = p?.fromVersion ?? status.schemaVersion;
  switch (p?.reason) {
    case 'storeMissing':
      return {
        what: 'The store file is not where this PC expects it.',
        next: [
          'If you moved or copied the TindahanPOS folder, put it back, then open TindahanPOS again.',
          'Otherwise, ask your support person to restore your latest backup.',
        ],
      };
    case 'configUnreadable':
      return {
        what: 'The settings file that says which store this PC uses cannot be read.',
        next: ['Ask your support person to check the TindahanPOS data folder.'],
      };
    case 'busy':
      return {
        what: 'Another program is using the store file, so TindahanPOS could not open it.',
        next: [
          'Close programs that may have the file open, such as a backup or file-sync program.',
          'Then close TindahanPOS and open it again.',
          'Do not delete, move or replace the store file.',
          SUPPORT,
        ],
      };
    case 'diskFull':
      return {
        what: 'The disk is full, so TindahanPOS could not open the store.',
        next: [
          'Free some space on this drive (empty the Recycle Bin, or move photos and videos).',
          'Then close TindahanPOS and open it again.',
        ],
      };
    case 'startFailed':
      return p.toVersion !== undefined
        ? {
            what: (
              <>
                The update to data version {p.toVersion} finished, but TindahanPOS could not start
                the store afterwards.
              </>
            ),
            next: [
              'Close TindahanPOS and open it again.',
              'If it fails again, call your support person and give them the safety copy location below. It holds your store as it was before the update.',
            ],
          }
        : {
            what: 'TindahanPOS could not start the store. This is a fault in the app.',
            next: ['Close TindahanPOS and open it again.', SUPPORT],
          };
    case 'unwritable':
      return {
        what: 'Windows does not let TindahanPOS save to the store folder, so it was not opened.',
        next: [
          'Ask your support person to give this Windows account permission to change the folder below.',
          'Then close TindahanPOS and open it again.',
        ],
      };
    case 'integrity':
      return {
        what: 'A check found damage inside the store file.',
        next: [
          'Do not delete, move or replace the store file.',
          'Ask your support person to restore your latest backup. The damaged file is kept as it is.',
        ],
      };
    case 'checksum':
      return {
        what: 'The store file was changed outside TindahanPOS, so it is not safe to open.',
        next: [
          'Do not delete, move or replace the store file.',
          'Ask your support person to check it, or to restore your latest backup.',
        ],
      };
    case 'storeMismatch':
      return {
        what: 'The store file does not match this PC’s settings.',
        next: ['Ask your support person to check the TindahanPOS data folder.'],
      };
    case 'newerSchema':
      return {
        what: (
          <>
            This store was saved by a newer version of TindahanPOS (data version {from ?? '?'}).
            This version ({status.appVersion}) cannot open it safely.
          </>
        ),
        next: [
          'Install the newer version of TindahanPOS again, then open it.',
          'Older versions never open newer data, so your records stay as they are.',
        ],
      };
    case 'diskSpace':
      return {
        what: 'There is not enough free space to make a safety copy before the update.',
        next: [
          <>
            Free up at least{' '}
            <strong data-testid="free-mb">
              {Math.max(1, Math.ceil((p.freeBytesNeeded ?? 0) / MB))} MB
            </strong>{' '}
            on this drive (empty the Recycle Bin, or move photos and videos).
          </>,
          'Then close TindahanPOS and open it again. The update runs by itself.',
        ],
      };
    case 'snapshot':
      return {
        what: 'The safety copy before the update could not be made, so the update did not start.',
        next: ['Close TindahanPOS and open it again.', SUPPORT],
      };
    case 'migration':
      return {
        what: (
          <>
            The update stopped before it finished. Your store data is still at version {from ?? '?'}
            , exactly as it was.
          </>
        ),
        next: [
          'Close TindahanPOS and open it again to retry the update.',
          'If it fails again, call your support person and give them the safety copy location below.',
        ],
      };
    case 'unreadable':
    default:
      return {
        what: 'The store file is damaged or is not a TindahanPOS store.',
        next: [
          'Do not delete, move or replace the store file.',
          'Ask your support person to restore your latest backup.',
        ],
      };
  }
}

function Location({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-label text-muted">{label}</dt>
      <dd
        className="rounded-control border border-rule bg-paper-2 px-3 py-2 font-mono text-label break-all select-all"
        data-testid={testId}
      >
        {value}
      </dd>
    </div>
  );
}

export function StoreProblem({ status, mode }: { status: AppStatus; mode: ProblemMode }) {
  const p = status.problem;
  const { what, next } = explain(p, status);
  return (
    <Screen title={TITLE[mode]} wide>
      <div
        data-testid="store-problem"
        data-reason={p?.reason ?? ''}
        className="flex flex-col gap-6"
      >
        <p>{what}</p>
        {p?.reason !== 'startFailed' && (
          <p className="rounded-control bg-paper-2 px-4 py-3" data-testid="data-safe">
            TindahanPOS did not change or delete anything in your store.
          </p>
        )}
        <section aria-labelledby="next-steps" className="flex flex-col gap-2">
          <h2 id="next-steps" className="font-semibold">
            What to do next
          </h2>
          <ol className="flex list-decimal flex-col gap-1 pl-6">
            {next.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
        </section>
        {(p?.storeFile || p?.snapshotPath) && (
          <dl className="flex flex-col gap-3">
            {p.storeFile && <Location label="Store file" value={p.storeFile} testId="store-file" />}
            {p.snapshotPath && (
              <Location
                label="Safety copy made before the update"
                value={p.snapshotPath}
                testId="snapshot-path"
              />
            )}
          </dl>
        )}
        <p className="text-label text-muted">
          App version {status.appVersion}
          {status.schemaVersion !== null ? ` · data version ${status.schemaVersion}` : ''}
        </p>
        <section aria-labelledby="support-file" className="flex flex-col gap-2">
          <h2 id="support-file" className="font-semibold">
            About &amp; diagnostics
          </h2>
          <Diagnostics storeOpen={false} />
        </section>
      </div>
    </Screen>
  );
}
