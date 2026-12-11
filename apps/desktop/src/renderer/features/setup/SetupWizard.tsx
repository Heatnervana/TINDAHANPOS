// T033 / AC-102: business → register → owner, then one setup.createStore. Nothing is saved until
// the last step succeeds; cancelling or closing the app discards the values (AC-103).
import { password as passwordRule, username as usernameRule } from '@tindahanpos/contracts';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { readCreated } from '../../lib/outcome.ts';
import { errorText, Intent, query, type SignedIn, type UserSummary } from '../../lib/pos.ts';
import { Button, Message, Screen, TextField } from '../../ui/controls.tsx';
import type { SetupValues } from './types.ts';

const STEPS = ['Business', 'Register', 'Owner account'] as const;
type Errors = Partial<Record<keyof SetupValues, string>>;

const EMPTY: SetupValues = {
  businessName: '',
  address: '',
  tin: '',
  registerName: 'Counter 1',
  registerNumber: '1',
  displayName: '',
  username: '',
  password: '',
  confirm: '',
};

function required(value: string, max: number, what: string): string | undefined {
  const v = value.trim();
  if (v.length === 0) return `Enter the ${what}.`;
  if (v.length > max) return `Use ${max} characters or fewer.`;
  return undefined;
}

/** Mirrors the service rules (data-model.md validation summary); the service checks again. */
function check(step: number, v: SetupValues): Errors {
  const e: Errors = {};
  const set = (k: keyof SetupValues, m: string | undefined) => {
    if (m) e[k] = m;
  };
  if (step === 0) {
    set('businessName', required(v.businessName, 120, 'business name'));
    set('address', required(v.address, 300, 'business address'));
    if (v.tin.trim().length > 20) e.tin = 'Use 20 characters or fewer.';
  } else if (step === 1) {
    set('registerName', required(v.registerName, 40, 'register name'));
    const n = Number(v.registerNumber);
    if (!/^\d{1,2}$/.test(v.registerNumber.trim()) || n < 1 || n > 99)
      e.registerNumber = 'Use a number from 1 to 99.';
  } else {
    set('displayName', required(v.displayName, 60, 'your name'));
    const u = usernameRule.safeParse(v.username);
    if (!u.success) e.username = u.error.issues[0]?.message ?? 'Check the username.';
    const p = passwordRule.safeParse(v.password);
    if (!p.success) e.password = p.error.issues[0]?.message ?? 'Check the password.';
    else if (v.password.trim().toLowerCase() === v.username.trim().toLowerCase())
      e.password = 'The password must not be the username.';
    if (!e.password && v.confirm !== v.password) e.confirm = 'The passwords do not match.';
  }
  return e;
}

export function SetupWizard({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  /**
   * `recoveryCode` is null when the answer was a replay (the code was already issued). `me` is the
   * owner, signed in with the password just typed (AC-102); null if that did not work, and the
   * owner then signs in on the sign-in screen.
   */
  onCreated: (recoveryCode: string | null, me: SignedIn | null) => void;
}) {
  const [step, setStep] = useState(0);
  const [values, setValues] = useState<SetupValues>(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [intent] = useState(() => new Intent());
  const firstField = useRef<HTMLInputElement>(null);

  useEffect(() => firstField.current?.focus(), [step]);
  // After a failed check, move focus to the first field in error (once it has rendered as invalid).
  useEffect(() => {
    if (Object.keys(errors).length > 0)
      document.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  const field = (key: keyof SetupValues) => ({
    value: values[key],
    error: errors[key],
    onChange: (ev: { target: { value: string } }) =>
      setValues((old) => ({ ...old, [key]: ev.target.value })),
  });

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const found = check(step, values);
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;
    if (step < STEPS.length - 1) {
      setStep(step + 1);
      return;
    }
    setBusy(true);
    const tin = values.tin.trim();
    const r = await intent.send<unknown>('setup.createStore', {
      business: { name: values.businessName, address: values.address, ...(tin ? { tin } : {}) },
      register: { name: values.registerName, number: Number(values.registerNumber) },
      owner: {
        displayName: values.displayName,
        username: values.username,
        password: values.password,
      },
    });
    if (!r.ok) {
      setBusy(false);
      setFormError(errorText(r.error));
      return;
    }
    const created = readCreated(r.result);
    onCreated(created.kind === 'created' ? created.recoveryCode : null, await signInOwner());
  }

  /** AC-102: the owner is signed in straight after setup, with the password they just chose. */
  async function signInOwner(): Promise<SignedIn | null> {
    const users = await query<UserSummary[]>('auth.listUsers');
    const owner = users.ok ? users.result.find((u) => u.role === 'owner') : undefined;
    if (!owner) return null;
    const r = await new Intent().send<SignedIn | { replayed: true }>('auth.signIn', {
      userId: owner.userId,
      secret: values.password,
    });
    return r.ok && 'session' in r.result ? r.result : null;
  }

  const back = () => (step === 0 ? onCancel() : setStep(step - 1));

  return (
    <Screen title="Set up your store">
      <p className="text-label text-muted" data-testid="setup-step">
        Step {step + 1} of {STEPS.length}: {STEPS[step]}
      </p>
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
        {step === 0 && (
          <>
            <TextField
              label="Business name"
              inputRef={firstField}
              autoComplete="organization"
              {...field('businessName')}
            />
            <TextField
              label="Business address"
              autoComplete="street-address"
              {...field('address')}
            />
            <TextField
              label="TIN (optional)"
              hint="You can add or correct tax details later."
              inputMode="numeric"
              {...field('tin')}
            />
          </>
        )}
        {step === 1 && (
          <>
            <TextField
              label="Register name"
              hint="The name of this counter or PC."
              inputRef={firstField}
              {...field('registerName')}
            />
            <TextField
              label="Register number"
              inputMode="numeric"
              className="max-w-40"
              {...field('registerNumber')}
            />
          </>
        )}
        {step === 2 && (
          <>
            <TextField
              label="Your name"
              hint="Shown on the sign-in screen."
              inputRef={firstField}
              autoComplete="name"
              {...field('displayName')}
            />
            <TextField
              label="Username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              {...field('username')}
            />
            <TextField
              label="Password"
              type="password"
              hint="At least 8 characters, and not the same as the username."
              autoComplete="new-password"
              maxLength={128}
              {...field('password')}
            />
            <TextField
              label="Type the password again"
              type="password"
              autoComplete="new-password"
              maxLength={128}
              {...field('confirm')}
            />
          </>
        )}
        {formError && <Message>{formError}</Message>}
        <div className="flex gap-3 pt-2">
          <Button type="submit" disabled={busy} data-testid="setup-next">
            {step < STEPS.length - 1 ? 'Next' : busy ? 'Creating your store…' : 'Create my store'}
          </Button>
          <Button variant="secondary" onClick={back} disabled={busy}>
            {step === 0 ? 'Cancel' : 'Back'}
          </Button>
        </div>
      </form>
    </Screen>
  );
}
