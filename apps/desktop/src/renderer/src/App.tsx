// Routes on the service's app.status (data-model.md state diagram). The service decides the mode;
// the window only shows it.
import { useCallback, useEffect, useState } from 'react';
import { RecoveryCode } from '../features/setup/RecoveryCode.tsx';
import { SetupWizard } from '../features/setup/SetupWizard.tsx';
import { TrainingBanner } from '../features/setup/TrainingBanner.tsx';
import { Welcome } from '../features/setup/Welcome.tsx';
import { SignInList } from '../features/sign-in/SignInList.tsx';
import { errorText, query, type AppStatus } from '../lib/pos.ts';
import { Button, Screen } from '../ui/controls.tsx';

const MODE_TEXT: Record<AppStatus['mode'], string> = {
  noStore: 'No store set up yet',
  ready: 'Store ready',
  training: 'Training store',
  recovery: 'Recovery mode',
  upgradeFailed: 'Upgrade could not be completed',
};

type View =
  | { kind: 'loading' }
  | { kind: 'unavailable'; text: string }
  | { kind: 'status'; status: AppStatus }
  | { kind: 'setup' }
  | { kind: 'recoveryCode'; code: string; businessName: string }
  | { kind: 'home'; businessName: string; codeAlreadyShown?: boolean };

export function App() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [status, setStatus] = useState<AppStatus | null>(null);

  const refresh = useCallback(async (): Promise<AppStatus | null> => {
    const r = await query<AppStatus>('app.status');
    if (r.ok) {
      setStatus(r.result);
      return r.result;
    }
    setStatus(null);
    setView({ kind: 'unavailable', text: errorText(r.error) });
    return null;
  }, []);

  useEffect(() => {
    let live = true;
    void query<AppStatus>('app.status').then((r) => {
      if (!live) return;
      setStatus(r.ok ? r.result : null);
      setView(
        r.ok
          ? { kind: 'status', status: r.result }
          : { kind: 'unavailable', text: errorText(r.error) },
      );
    });
    return () => {
      live = false;
    };
  }, []);

  const showStatus = () =>
    void refresh().then((s) => {
      if (s) setView({ kind: 'status', status: s });
    });

  return (
    <div className="flex h-full flex-col">
      {status?.mode === 'training' && <TrainingBanner />}
      {renderView()}
      <footer className="flex justify-between gap-4 border-t border-rule-2 px-6 py-2 text-label text-muted">
        <span data-testid="app-mode" data-mode={status?.mode ?? ''} role="status">
          {status
            ? MODE_TEXT[status.mode]
            : view.kind === 'loading'
              ? 'Connecting to the store service…'
              : ''}
        </span>
        <span className="tabular-nums" data-testid="build-id">
          Build {window.pos.build.buildId}
        </span>
      </footer>
    </div>
  );

  function renderView() {
    switch (view.kind) {
      case 'loading':
        return <main className="flex-1" aria-busy="true" />;
      case 'unavailable':
        return (
          <Screen title="TindahanPOS">
            <p>{view.text}</p>
            <div>
              <Button onClick={showStatus}>Try again</Button>
            </div>
          </Screen>
        );
      case 'setup':
        return (
          <SetupWizard
            onCancel={showStatus}
            onCreated={(code, businessName) => {
              // Only the footer status is refreshed here: a failed status query must never replace
              // the one-time recovery code before the owner has written it down.
              void query<AppStatus>('app.status').then((r) => {
                if (r.ok) setStatus(r.result);
              });
              setView(
                code
                  ? { kind: 'recoveryCode', code, businessName }
                  : { kind: 'home', businessName, codeAlreadyShown: true },
              );
            }}
          />
        );
      case 'recoveryCode':
        return (
          <RecoveryCode
            code={view.code}
            onDone={() => setView({ kind: 'home', businessName: view.businessName })}
          />
        );
      case 'home':
        return (
          <Screen title={view.businessName}>
            <p data-testid="home">
              Your store is set up. Selling and accounts arrive in the next builds.
            </p>
            {view.codeAlreadyShown && (
              <p data-testid="code-already-shown">
                The recovery code for this store was already issued and is not shown again. If you
                did not write it down, sign in as the owner and get a new code.
              </p>
            )}
          </Screen>
        );
      case 'status':
        return statusView(view.status);
    }
  }

  function statusView(s: AppStatus) {
    switch (s.mode) {
      case 'noStore':
        return <Welcome onSetUp={() => setView({ kind: 'setup' })} onTrainingOpened={showStatus} />;
      case 'ready':
      case 'training':
        return (
          <SignInList
            storeName={s.store?.businessName ?? 'TindahanPOS'}
            training={s.mode === 'training'}
          />
        );
      case 'recovery':
        return (
          <Screen title="TindahanPOS cannot open the store">
            <p data-testid="recovery-mode">
              The store data could not be opened safely, so nothing was changed. Ask your support
              person for help. Your data has not been deleted.
            </p>
          </Screen>
        );
      case 'upgradeFailed':
        return (
          <Screen title="The update could not be finished">
            <p>
              The store data is unchanged and still at its previous version. Ask your support person
              for help before using this PC for sales.
            </p>
          </Screen>
        );
    }
  }
}
