// T042 / AC-105, AC-203, AC-204: pick your name, then enter your PIN or password (auth.signIn).
import { DEMO_ACCOUNTS } from '@tindahanpos/contracts';
import { useEffect, useState } from 'react';
import {
  errorText,
  Intent,
  query,
  ROLE_TEXT,
  type SignedIn,
  type UserSummary,
} from '../../lib/pos.ts';
import { Button, Message, Screen, Status } from '../../ui/controls.tsx';
import { ForgotOwner } from './ForgotOwner.tsx';
import { SecretEntry } from './SecretEntry.tsx';

type Users =
  { kind: 'loading' } | { kind: 'error'; text: string } | { kind: 'loaded'; users: UserSummary[] };

/** The active users, for the sign-in and lock screens (names and roles only). */
export function useUsers() {
  const [state, setState] = useState<Users>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void query<UserSummary[]>('auth.listUsers').then((r) => {
      if (!live) return;
      setState(
        r.ok ? { kind: 'loaded', users: r.result } : { kind: 'error', text: errorText(r.error) },
      );
    });
    return () => {
      live = false;
    };
  }, [attempt]);
  return { state, retry: () => setAttempt((n) => n + 1) };
}

export function UserList({
  state,
  retry,
  training,
  label,
  exclude,
  onPick,
}: {
  state: Users;
  retry: () => void;
  training: boolean;
  label: string;
  exclude?: string;
  onPick: (user: UserSummary) => void;
}) {
  if (state.kind === 'loading') {
    return (
      <ul className="flex flex-col gap-2" aria-busy="true" aria-label="Loading users">
        {[0, 1].map((i) => (
          <li key={i} className="h-14 rounded-well bg-paper-2" />
        ))}
      </ul>
    );
  }
  if (state.kind === 'error') {
    return (
      <div className="flex flex-col items-start gap-3">
        <Message>{state.text}</Message>
        <Button variant="secondary" onClick={retry}>
          Try again
        </Button>
      </div>
    );
  }
  return (
    <ul className="flex flex-col border-t border-ink" aria-label={label}>
      {state.users
        .filter((u) => u.userId !== exclude)
        .map((u) => {
          const demo = training ? DEMO_ACCOUNTS.find((a) => a.role === u.role) : undefined;
          return (
            <li key={u.userId} className="border-b border-rule">
              <button
                type="button"
                className="flex w-full items-baseline justify-between gap-4 px-1 py-3 text-left hover:bg-paper-2"
                data-testid="user-row"
                onClick={() => onPick(u)}
              >
                <span className="font-semibold text-ink">{u.displayName}</span>
                <span className="text-label text-muted">
                  {ROLE_TEXT[u.role]}
                  {demo && (
                    <>
                      {' · '}
                      {u.secretKind === 'pin' ? 'PIN' : 'password'}{' '}
                      <span
                        className="font-[Consolas,monospace] text-ink"
                        data-testid="demo-secret"
                      >
                        {demo.demoSecret}
                      </span>
                    </>
                  )}
                </span>
              </button>
            </li>
          );
        })}
    </ul>
  );
}

export function SignIn({
  storeName,
  training,
  notice,
  onSignedIn,
}: {
  storeName: string;
  training: boolean;
  notice: string | null;
  onSignedIn: (signedIn: SignedIn) => void;
}) {
  const users = useUsers();
  const [picked, setPicked] = useState<UserSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);
  const [intent] = useState(() => new Intent());
  const [forgot, setForgot] = useState(false);

  async function signIn(user: UserSummary, secret: string) {
    setBusy(true);
    const r = await intent.send<SignedIn | { replayed: true }>('auth.signIn', {
      userId: user.userId,
      secret,
    });
    setBusy(false);
    if (r.ok && 'session' in r.result) return onSignedIn(r.result);
    // A replay carries no token (the first answer was lost): sign in again with a new request.
    setError(r.ok ? 'Please sign in again.' : errorText(r.error));
    setTries((n) => n + 1);
  }

  const back = () => {
    setPicked(null);
    setError(null);
    // The focused PIN field goes away: start again from the heading (review a11y-6).
    setTimeout(() => document.getElementById('screen-title')?.focus(), 0);
  };

  if (forgot) return <ForgotOwner onDone={() => setForgot(false)} />;

  return (
    <Screen title={storeName} wide>
      <Status
        text={notice}
        testId="session-notice"
        className="rounded-well bg-warning-soft px-4 py-3 text-warning-soft-ink"
      />
      {picked ? (
        <SecretEntry
          key={`${picked.userId}-${tries}`}
          user={picked}
          busy={busy}
          error={error}
          submitLabel="Sign in"
          onSubmit={(secret) => void signIn(picked, secret)}
          onBack={back}
        />
      ) : (
        <>
          <p data-testid="sign-in">Who is signing in? Pick your name.</p>
          <UserList
            {...users}
            training={training}
            label="People who can sign in"
            onPick={setPicked}
          />
          {/* The training store has no recovery code (US5 is for the real store). */}
          {!training && (
            <div>
              <Button
                variant="secondary"
                onClick={() => setForgot(true)}
                data-testid="forgot-owner"
              >
                Forgot owner password?
              </Button>
            </div>
          )}
        </>
      )}
      {training && (
        <p className="text-label text-muted">
          These demo accounts exist only in the training store. Close the app to leave training.
        </p>
      )}
    </Screen>
  );
}
