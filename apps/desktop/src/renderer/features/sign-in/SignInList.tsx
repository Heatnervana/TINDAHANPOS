// AC-105: with a store on this PC the app opens on its sign-in screen. The list of active users is
// real (auth.listUsers); signing in itself arrives with US2 (auth.signIn, T039–T042).
import { DEMO_ACCOUNTS } from '@tindahanpos/contracts';
import { useEffect, useState } from 'react';
import { errorText, query, type UserSummary } from '../../lib/pos.ts';
import { Button, Message, Screen } from '../../ui/controls.tsx';

const ROLE_TEXT = { owner: 'Owner', manager: 'Manager', cashier: 'Cashier' } as const;

type State =
  { kind: 'loading' } | { kind: 'error'; text: string } | { kind: 'loaded'; users: UserSummary[] };

export function SignInList({ storeName, training }: { storeName: string; training: boolean }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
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

  return (
    <Screen title={storeName} wide>
      <p data-testid="sign-in">Sign in to start. Signing in is not available in this build yet.</p>
      {state.kind === 'loading' && (
        <ul className="flex flex-col gap-2" aria-busy="true" aria-label="Loading users">
          {[0, 1].map((i) => (
            <li key={i} className="h-14 rounded-well bg-paper-2" />
          ))}
        </ul>
      )}
      {state.kind === 'error' && (
        <div className="flex flex-col items-start gap-3">
          <Message>{state.text}</Message>
          <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
        </div>
      )}
      {state.kind === 'loaded' && (
        <ul className="flex flex-col border-t border-ink" aria-label="People who can sign in">
          {state.users.map((u) => {
            const demo = training ? DEMO_ACCOUNTS.find((a) => a.role === u.role) : undefined;
            return (
              <li
                key={u.userId}
                className="flex items-baseline justify-between gap-4 border-b border-rule px-1 py-3"
                data-testid="user-row"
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
              </li>
            );
          })}
        </ul>
      )}
      {training && (
        <p className="text-label text-muted">
          These demo accounts exist only in the training store. Close the app to leave training.
        </p>
      )}
    </Screen>
  );
}
