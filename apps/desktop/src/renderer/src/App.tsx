// Routes on the service's app.status (data-model.md state diagram) and on this window's session.
// The service decides the mode, who is signed in and when the screen locks; the window only shows it.
import { createHeartbeat, ROLE_PERMISSIONS } from '@tindahanpos/domain';
import { useCallback, useEffect, useState } from 'react';
import { LockScreen } from '../features/auth/LockScreen.tsx';
import { SignIn } from '../features/auth/SignIn.tsx';
import { SettingsScreen } from '../features/settings/SettingsScreen.tsx';
import { AuditScreen } from '../features/audit/AuditScreen.tsx';
import { RecoveryCode } from '../features/setup/RecoveryCode.tsx';
import { SetupWizard } from '../features/setup/SetupWizard.tsx';
import { TrainingBanner } from '../features/setup/TrainingBanner.tsx';
import { DiskBanner } from '../features/startup/DiskBanner.tsx';
import { Starting } from '../features/startup/Starting.tsx';
import { StoreProblem } from '../features/startup/StoreProblem.tsx';
import { Welcome } from '../features/setup/Welcome.tsx';
import { UsersScreen, type MeChange } from '../features/users/UsersScreen.tsx';
import { TillScreen } from '../features/till/TillScreen.tsx';
import { ProductsScreen } from '../features/products/ProductsScreen.tsx';
import { DaySummaryScreen } from '../features/day/DaySummaryScreen.tsx';
import {
  errorText,
  hasSession,
  onSessionProblem,
  query,
  ROLE_TEXT,
  sendOnce,
  setSessionToken,
  type AppStatus,
  type SignedIn,
} from '../lib/pos.ts';
import { sessionNotice } from '../lib/session-notice.ts';
import { Button, Screen } from '../ui/controls.tsx';

const MODE_TEXT: Record<AppStatus['mode'], string> = {
  starting: 'Opening the store',
  noStore: 'No store set up yet',
  ready: 'Store ready',
  training: 'Training store',
  recovery: 'Recovery mode',
  refused: 'Store not opened: it needs a newer version',
  upgradeFailed: 'Upgrade could not be completed',
};

/** R-6: at most one session.touch per 15 s while someone is working. */
const HEARTBEAT_MS = 15_000;
/** How often the window asks again while the store is opening. */
const STARTING_POLL_MS = 1_000;
/** How long a first status query may keep timing out before the window reports the service down. */
const STARTUP_PATIENCE_MS = 15 * 60_000;

type View =
  | { kind: 'loading' }
  | { kind: 'opening' }
  | { kind: 'unavailable'; text: string }
  | { kind: 'status'; status: AppStatus }
  | { kind: 'setup' }
  | { kind: 'recoveryCode'; code: string; status: AppStatus | null };

type Page = 'home' | 'products' | 'day' | 'users' | 'audit' | 'settings';

interface Auth {
  me: SignedIn;
  locked: boolean;
}

export function App() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [auth, setAuth] = useState<Auth | null>(null);
  const [page, setPage] = useState<Page>('home');
  const [notice, setNotice] = useState<string | null>(null);
  const [codeAlreadyShown, setCodeAlreadyShown] = useState(false);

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

  const showStatus = useCallback(
    () =>
      void refresh().then((s) => {
        if (s) setView({ kind: 'status', status: s });
      }),
    [refresh],
  );

  const signedIn = useCallback((me: SignedIn) => {
    setSessionToken(me.session.token);
    setAuth({ me, locked: false });
    setPage('home');
    setNotice(null);
  }, []);

  /** The signed-in person edited themselves: new name or role, so new menus (review 7). */
  const meChanged = useCallback((change: MeChange) => {
    setAuth((a) => {
      if (!a) return a;
      const role = change.role ?? a.me.user.role;
      return {
        ...a,
        me: {
          ...a.me,
          user: { ...a.me.user, displayName: change.displayName ?? a.me.user.displayName, role },
          permissions: [...ROLE_PERMISSIONS[role]],
        },
      };
    });
  }, []);

  /** The session ended without this window asking (AC-205, AC-207): back to sign-in, with why. */
  const ended = useCallback(
    (reason: unknown) => {
      setSessionToken(null);
      setAuth(null);
      setNotice(sessionNotice(reason));
      showStatus();
    },
    [showStatus],
  );

  // The first status query. While the service opens the store, a step can hold it for longer than
  // a request may wait (review 3): a timeout at start shows "Opening the store" and asks again.
  useEffect(() => {
    let live = true;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const since = Date.now();
    const ask = () =>
      void query<AppStatus>('app.status').then((r) => {
        if (!live) return;
        if (
          !r.ok &&
          r.error.code === 'SERVICE_UNAVAILABLE' &&
          Date.now() - since < STARTUP_PATIENCE_MS
        ) {
          setView({ kind: 'opening' });
          retry = setTimeout(ask, STARTING_POLL_MS);
          return;
        }
        setStatus(r.ok ? r.result : null);
        setView(
          r.ok
            ? { kind: 'status', status: r.result }
            : { kind: 'unavailable', text: errorText(r.error) },
        );
      });
    ask();
    return () => {
      live = false;
      if (retry) clearTimeout(retry);
    };
  }, []);

  // While the store opens (an upgrade can take minutes), ask again every second (review 3).
  const starting = status?.mode === 'starting';
  useEffect(() => {
    if (!starting) return;
    const timer = setInterval(() => {
      void query<AppStatus>('app.status').then((r) => {
        if (r.ok && r.result.mode !== 'starting') {
          setStatus(r.result);
          setView({ kind: 'status', status: r.result });
        }
      });
    }, STARTING_POLL_MS);
    return () => clearInterval(timer);
  }, [starting]);

  // AC-606: the service sends disk.state when the margin changes (and to a window that connects);
  // a status query also carries it.
  useEffect(
    () =>
      window.pos.on('disk.state', (data) => {
        const state = data['state'];
        if (state === 'ok' || state === 'warning' || state === 'critical') {
          setStatus((s) => (s ? { ...s, diskState: state } : s));
        }
      }),
    [],
  );

  // What the service says about this window's session, as an event or as a refused request.
  useEffect(() => {
    const offLocked = window.pos.on('session.locked', () => {
      if (hasSession()) setAuth((a) => (a ? { ...a, locked: true } : a));
    });
    const offEnded = window.pos.on('session.ended', (data) => {
      if (hasSession()) ended(data['reason']);
    });
    const offProblem = onSessionProblem((error) => {
      if (error.code === 'SESSION_LOCKED') setAuth((a) => (a ? { ...a, locked: true } : a));
      else ended(error.details?.['reason']);
    });
    return () => {
      offLocked();
      offEnded();
      offProblem();
    };
  }, [ended]);

  const working = auth !== null && !auth.locked;

  const lock = useCallback(() => {
    void sendOnce('auth.lock').then((r) => {
      if (r.ok) setAuth((a) => (a ? { ...a, locked: true } : a));
    });
  }, []);

  // Heartbeats while someone works, and Ctrl+L to lock (AC-203). Nothing runs while locked.
  useEffect(() => {
    if (!working) return;
    const beat = createHeartbeat({
      intervalMs: HEARTBEAT_MS,
      send: () => void query('session.touch'),
    });
    const activity = () => beat.activity();
    const keys = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        lock();
      }
    };
    window.addEventListener('keydown', activity, true);
    window.addEventListener('pointerdown', activity, true);
    window.addEventListener('keydown', keys);
    return () => {
      beat.stop();
      window.removeEventListener('keydown', activity, true);
      window.removeEventListener('pointerdown', activity, true);
      window.removeEventListener('keydown', keys);
    };
  }, [working, lock]);

  const signOut = () => {
    void sendOnce('auth.signOut').then(() => {
      setSessionToken(null);
      setAuth(null);
      setNotice(null);
    });
  };

  return (
    <div className="flex h-full flex-col">
      {status?.mode === 'training' && <TrainingBanner />}
      <DiskBanner state={status?.diskState ?? 'ok'} />
      {status?.auditIntegrity &&
        auth &&
        !auth.locked &&
        auth.me.permissions.includes('audit.view') && (
          <div
            className="w-full bg-danger-soft px-6 py-2 text-center font-semibold text-danger-soft-ink"
            role="alert"
            data-testid="audit-integrity-banner"
          >
            The audit history was changed outside TindahanPOS, starting at entry #
            {status.auditIntegrity.firstBadSeq}. TindahanPOS still works. Keep this PC&apos;s data
            as it is and contact support.
          </div>
        )}
      {working && auth && view.kind === 'status' && renderBar(auth.me)}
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

  function renderBar(me: SignedIn) {
    const can = (p: string) => me.permissions.includes(p);
    const nav = (target: Page, label: string) => (
      <Button
        variant={page === target ? 'primary' : 'secondary'}
        aria-current={page === target ? 'page' : undefined}
        onClick={() => setPage(target)}
      >
        {label}
      </Button>
    );
    return (
      <nav
        className="flex flex-wrap items-center gap-2 border-b border-rule px-6 py-2"
        aria-label="Main"
      >
        <span className="mr-auto text-label text-muted" data-testid="signed-in-as">
          <span className="font-semibold text-ink">{me.user.displayName}</span> ·{' '}
          {ROLE_TEXT[me.user.role]}
        </span>
        {nav('home', can('sale.sell') ? 'Till' : 'Home')}
        {can('catalog.manage') && nav('products', 'Products')}
        {can('day.summary') && nav('day', 'Day summary')}
        {(can('user.manage') || can('user.resetCashierPin')) && nav('users', 'People')}
        {nav('audit', 'Audit history')}
        {nav('settings', 'Settings')}
        <Button variant="secondary" onClick={lock} data-testid="lock">
          Lock <span className="ml-2 text-label text-muted">Ctrl+L</span>
        </Button>
        <Button variant="secondary" onClick={signOut} data-testid="sign-out">
          Sign out
        </Button>
      </nav>
    );
  }

  function renderView() {
    switch (view.kind) {
      case 'loading':
        return <main className="flex-1" aria-busy="true" />;
      case 'opening':
        return <Starting />;
      case 'unavailable':
        return (
          <Screen title="TindahanPOS">
            <p>{view.text}</p>
            <div>
              <Button onClick={showStatus} autoFocus>
                Try again
              </Button>
            </div>
          </Screen>
        );
      case 'setup':
        return (
          <SetupWizard
            onCancel={showStatus}
            onCreated={(code, me) => {
              if (me) signedIn(me);
              setCodeAlreadyShown(code === null);
              // A failed status query must never replace the one-time recovery code, so the view
              // only changes here, never in the query's callback.
              void query<AppStatus>('app.status').then((r) => {
                if (!r.ok) return;
                setStatus(r.result);
                if (!code) setView({ kind: 'status', status: r.result });
              });
              if (code) setView({ kind: 'recoveryCode', code, status: null });
            }}
          />
        );
      case 'recoveryCode':
        // Locking (Ctrl+L or idle) hides the one-time code; unlocking shows it again (review 3).
        if (auth?.locked) {
          return <LockScreen locked={auth.me} training={false} onUnlocked={signedIn} />;
        }
        return <RecoveryCode code={view.code} onDone={showStatus} />;
      case 'status':
        return statusView(status ?? view.status);
    }
  }

  function statusView(s: AppStatus) {
    switch (s.mode) {
      case 'starting':
        return <Starting />;
      case 'noStore':
        return <Welcome onSetUp={() => setView({ kind: 'setup' })} onTrainingOpened={showStatus} />;
      case 'ready':
      case 'training': {
        const storeName = s.store?.businessName ?? 'TindahanPOS';
        const training = s.mode === 'training';
        if (!auth) {
          return (
            <SignIn
              storeName={storeName}
              training={training}
              notice={notice}
              onSignedIn={signedIn}
            />
          );
        }
        if (auth.locked) {
          return <LockScreen locked={auth.me} training={training} onUnlocked={signedIn} />;
        }
        if (page === 'users') return <UsersScreen me={auth.me} onMeChanged={meChanged} />;
        if (page === 'products') return <ProductsScreen />;
        if (page === 'day') return <DaySummaryScreen />;
        if (page === 'audit') {
          return <AuditScreen me={auth.me} onIntegrityChecked={() => void refresh()} />;
        }
        if (page === 'settings') {
          return (
            <SettingsScreen
              me={auth.me}
              training={training}
              onStoreChanged={() => void refresh()}
              onTrainingOpened={() => {
                setSessionToken(null);
                setAuth(null);
                // The service switches as soon as the command has committed, before it reads the
                // next request, so the status query already sees training mode.
                showStatus();
              }}
            />
          );
        }
        if (auth.me.permissions.includes('sale.sell')) {
          // The till is the home page; a new person or an unlock mounts it afresh (R-208, FR-029).
          return (
            <div className="flex min-h-0 flex-1 flex-col" data-testid="home">
              {codeAlreadyShown && (
                <p
                  className="bg-warning-soft px-6 py-2 text-warning-soft-ink"
                  data-testid="code-already-shown"
                >
                  The recovery code for this store was already issued and is not shown again. If you
                  did not write it down, get a new code in Settings → Recovery code.
                </p>
              )}
              <TillScreen
                key={`${auth.me.user.userId}-${auth.me.session.token}`}
                me={auth.me}
                storeName={storeName}
              />
            </div>
          );
        }
        return (
          <Screen title={storeName}>
            <p data-testid="home">Signed in as {auth.me.user.displayName}.</p>
            {codeAlreadyShown && (
              <p data-testid="code-already-shown">
                The recovery code for this store was already issued and is not shown again. If you
                did not write it down, get a new code in Settings → Recovery code.
              </p>
            )}
          </Screen>
        );
      }
      case 'recovery':
      case 'refused':
      case 'upgradeFailed':
        return <StoreProblem status={s} mode={s.mode} />;
    }
  }
}
