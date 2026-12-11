// T066 / US5: "Forgot owner password" from the sign-in screen (AC-501–AC-503). The owner types the
// recovery code and a new password; the service sets it and issues the next code, which is shown
// once. Without the password and the code there is no way in, and the screen says so (AC-503).
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { errorText, Intent } from '../../lib/pos.ts';
import { Button, Message, Screen, TextField } from '../../ui/controls.tsx';
import { RecoveryCode } from '../setup/RecoveryCode.tsx';

export function ForgotOwner({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [errors, setErrors] = useState<{ code?: string; password?: string; again?: string }>({});
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [next, setNext] = useState<string | null>(null);
  const [replayed, setReplayed] = useState(false);
  const [intent] = useState(() => new Intent());
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const e: typeof errors = {};
    if (code.trim().length === 0) e.code = 'Type the recovery code from setup.';
    if (password.length < 8) e.password = 'Use at least 8 characters.';
    else if (again !== password) e.again = 'The two passwords are not the same.';
    setErrors(e);
    if (Object.keys(e).length > 0 || busy) return;
    setBusy(true);
    setRefused(null);
    const r = await intent.send<{ newRecoveryCode: string } | { replayed: true }>(
      'auth.recoverOwner',
      { recoveryCode: code.trim(), newPassword: password },
    );
    setBusy(false);
    if (!r.ok) {
      setRefused(errorText(r.error));
      return;
    }
    setPassword('');
    setAgain('');
    if ('newRecoveryCode' in r.result) setNext(r.result.newRecoveryCode);
    else setReplayed(true);
  }

  if (next) {
    return (
      <RecoveryCode
        code={next}
        title="Write down your new recovery code"
        intro="The owner password is changed. Your old recovery code no longer works: this is the new one. Write it on paper and keep it somewhere safe, away from this PC."
        onDone={onDone}
      />
    );
  }
  if (replayed) {
    return (
      <Screen title="Owner password changed">
        <p>
          The password was changed, but the new recovery code was not shown. After you sign in, get
          a new code in Settings → Recovery code.
        </p>
        <div>
          <Button onClick={onDone}>Back to sign in</Button>
        </div>
      </Screen>
    );
  }

  return (
    <Screen title="Forgot owner password">
      <p>
        Type the recovery code you wrote down when the store was set up, then choose a new owner
        password.
      </p>
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
        <TextField
          label="Recovery code"
          inputRef={first}
          autoComplete="off"
          spellCheck={false}
          maxLength={64}
          value={code}
          error={errors.code}
          onChange={(e) => setCode(e.target.value)}
          data-testid="recover-code"
        />
        <TextField
          label="New owner password (8 characters or more)"
          type="password"
          autoComplete="new-password"
          maxLength={128}
          value={password}
          error={errors.password}
          onChange={(e) => setPassword(e.target.value)}
          data-testid="recover-password"
        />
        <TextField
          label="Type the new password again"
          type="password"
          autoComplete="new-password"
          maxLength={128}
          value={again}
          error={errors.again}
          onChange={(e) => setAgain(e.target.value)}
          data-testid="recover-again"
        />
        {refused && <Message>{refused}</Message>}
        <div className="flex gap-3">
          <Button type="submit" disabled={busy} data-testid="recover-submit">
            {busy ? 'Checking…' : 'Set the new password'}
          </Button>
          <Button variant="secondary" onClick={onDone}>
            Back
          </Button>
        </div>
      </form>
      <section
        className="flex flex-col gap-2 border-t border-rule pt-4"
        aria-label="Lost the code too?"
        data-testid="no-back-door"
      >
        <h2 className="text-body font-semibold text-ink">Lost the recovery code too?</h2>
        <p>
          TindahanPOS has no back door. Without the owner password or the recovery code, no one can
          sign in as the owner, not even support. Support can help only after checking that you own
          this business. Your sales and records stay on this PC, unchanged.
        </p>
        <p className="text-label text-muted">
          Another owner of this store can also reset your password from People.
        </p>
      </section>
    </Screen>
  );
}
