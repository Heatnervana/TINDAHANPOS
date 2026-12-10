// T042 / AC-203: the locked screen shows no business data. The same person unlocks with their secret,
// or someone else signs in here, which ends the locked session (auth.unlock with their user id).
import { ROLE_PERMISSIONS } from '@tindahanpos/domain';
import { useState } from 'react';
import {
  errorText,
  Intent,
  type SessionInfo,
  type SignedIn,
  type UserSummary,
} from '../../lib/pos.ts';
import { Button, Screen } from '../../ui/controls.tsx';
import { SecretEntry } from './SecretEntry.tsx';
import { UserList, useUsers } from './SignIn.tsx';

export function LockScreen({
  locked,
  training,
  onUnlocked,
}: {
  locked: SignedIn;
  training: boolean;
  onUnlocked: (signedIn: SignedIn) => void;
}) {
  const [other, setOther] = useState<UserSummary | null>(null);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);
  const [intent] = useState(() => new Intent());
  const users = useUsers();
  const who = other ?? locked.user;

  async function unlock(secret: string) {
    setBusy(true);
    const r = await intent.send<{ session: SessionInfo } | { replayed: true }>('auth.unlock', {
      userId: who.userId,
      secret,
    });
    setBusy(false);
    if (r.ok && 'session' in r.result) {
      return onUnlocked({
        session: r.result.session,
        user: who,
        permissions: [...ROLE_PERMISSIONS[who.role]],
      });
    }
    setError(r.ok ? 'Please try again.' : errorText(r.error));
    setTries((n) => n + 1);
  }

  const reset = () => {
    setOther(null);
    setSwitching(false);
    setError(null);
  };

  return (
    <Screen title="Screen locked">
      <p data-testid="locked">
        {other
          ? `${other.displayName}: signing in ends the locked session of ${locked.user.displayName}.`
          : `Locked by ${locked.user.displayName}.`}
      </p>
      {switching && !other ? (
        <>
          <UserList
            {...users}
            training={training}
            label="Switch to"
            exclude={locked.user.userId}
            onPick={(u) => {
              setOther(u);
              setError(null);
            }}
          />
          <div>
            <Button variant="secondary" onClick={reset}>
              Back
            </Button>
          </div>
        </>
      ) : (
        <>
          <SecretEntry
            key={`${who.userId}-${tries}`}
            user={who}
            busy={busy}
            error={error}
            submitLabel={other ? 'Sign in' : 'Unlock'}
            onSubmit={(secret) => void unlock(secret)}
            {...(other ? { onBack: reset } : {})}
          />
          {!other && (
            <div>
              <Button
                variant="secondary"
                onClick={() => setSwitching(true)}
                data-testid="switch-user"
              >
                Switch user
              </Button>
            </div>
          )}
        </>
      )}
    </Screen>
  );
}
