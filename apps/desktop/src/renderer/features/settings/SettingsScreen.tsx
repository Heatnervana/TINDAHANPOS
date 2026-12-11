// T042c: Settings. Business and register details (owner), the idle lock period (owner, manager; a
// cashier with a manager's approval, US3), the training store (owner, manager) and the own PIN or
// password (everyone). Sections a role cannot use are not shown; the service refuses them anyway
// (FR-020).
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { errorText, Intent, query, type SignedIn } from '../../lib/pos.ts';
import { secretIssue } from '@tindahanpos/domain';
import { Button, Message, Screen, TextField } from '../../ui/controls.tsx';
import { AskManager } from '../override/AskManager.tsx';

interface Settings {
  business: {
    name: string;
    tradeName: string | null;
    address: string;
    tin: string | null;
    branchCode: string | null;
    rdoCode: string | null;
  };
  register: { name: string; number: number };
  idleLockMinutes: number;
}

export function SettingsScreen({
  me,
  training,
  onTrainingOpened,
  onStoreChanged,
}: {
  me: SignedIn;
  training: boolean;
  onTrainingOpened: () => void;
  /** The business name is shown elsewhere (app.status): refresh it after a save. */
  onStoreChanged: () => void;
}) {
  const can = (p: string) => me.permissions.includes(p);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Loaded once. After a save each form keeps what was saved; reloading here would rebuild the
  // forms from values that are not yet current and drop their "saved" message.
  useEffect(() => {
    let live = true;
    void query<Settings>('settings.get').then((r) => {
      if (!live) return;
      if (r.ok) setSettings(r.result);
      else setLoadError(errorText(r.error));
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <Screen title="Settings" wide>
      {loadError && <Message>{loadError}</Message>}
      {!settings && !loadError && <div className="h-28 rounded-well bg-paper-2" aria-busy="true" />}
      {settings && can('settings.business') && (
        <BusinessForm settings={settings} onSaved={onStoreChanged} />
      )}
      {settings && can('settings.business') && <RegisterForm settings={settings} />}
      {settings && (
        <IdleForm
          minutes={settings.idleLockMinutes}
          allowed={can('settings.idleLock')}
          requesterId={me.user.userId}
        />
      )}
      <OwnSecretForm me={me} />
      {can('training.manage') && !training && <TrainingSection onOpened={onTrainingOpened} />}
    </Screen>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border-t border-ink pt-4" aria-label={title}>
      <h2 className="text-body font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

/** One save button per section; each save is one user intent (one opId). */
function useSave() {
  const [intent] = useState(() => new Intent());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  async function save(payload: Record<string, unknown>, okText: string): Promise<boolean> {
    setBusy(true);
    setMessage(null);
    const r = await intent.send('settings.update', payload);
    setBusy(false);
    setMessage(r.ok ? { ok: true, text: okText } : { ok: false, text: errorText(r.error) });
    return r.ok;
  }
  const feedback = message ? (
    message.ok ? (
      <p role="status">{message.text}</p>
    ) : (
      <Message>{message.text}</Message>
    )
  ) : null;
  return { busy, save, feedback };
}

function BusinessForm({ settings, onSaved }: { settings: Settings; onSaved: () => void }) {
  const b = settings.business;
  const [v, setV] = useState({
    name: b.name,
    tradeName: b.tradeName ?? '',
    address: b.address,
    tin: b.tin ?? '',
    branchCode: b.branchCode ?? '',
    rdoCode: b.rdoCode ?? '',
  });
  const [errors, setErrors] = useState<Partial<Record<keyof typeof v, string>>>({});
  const { busy, save, feedback } = useSave();
  const field = (key: keyof typeof v, label: string, extra: Record<string, unknown> = {}) => (
    <TextField
      label={label}
      value={v[key]}
      error={errors[key]}
      onChange={(e) => setV((o) => ({ ...o, [key]: e.target.value }))}
      {...extra}
    />
  );

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const e: typeof errors = {};
    if (!v.name.trim()) e.name = 'Enter the business name.';
    else if (v.name.trim().length > 120) e.name = 'Use 120 characters or fewer.';
    if (v.tradeName.trim().length > 120) e.tradeName = 'Use 120 characters or fewer.';
    if (!v.address.trim()) e.address = 'Enter the business address.';
    else if (v.address.trim().length > 300) e.address = 'Use 300 characters or fewer.';
    if (v.tin.trim().length > 20) e.tin = 'Use 20 characters or fewer.';
    if (v.branchCode.trim() && !/^\d{5}$/.test(v.branchCode.trim()))
      e.branchCode = 'Use 5 digits, or leave it empty.';
    if (v.rdoCode.trim().length > 10) e.rdoCode = 'Use 10 characters or fewer.';
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    const opt = (s: string) => s.trim() || undefined;
    const business = Object.fromEntries(
      Object.entries({
        name: v.name.trim(),
        tradeName: opt(v.tradeName),
        address: v.address.trim(),
        tin: opt(v.tin),
        branchCode: opt(v.branchCode),
        rdoCode: opt(v.rdoCode),
      }).filter(([, value]) => value !== undefined),
    );
    if (await save({ business }, 'Business details saved.')) onSaved();
  }

  return (
    <Section title="Business">
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
        {field('name', 'Business name')}
        {field('tradeName', 'Trade name (optional)')}
        {field('address', 'Business address')}
        {field('tin', 'TIN (optional)')}
        {field('branchCode', 'Branch code (optional, 5 digits)', { inputMode: 'numeric' })}
        {field('rdoCode', 'RDO code (optional)')}
        {feedback}
        <div>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save business details'}
          </Button>
        </div>
      </form>
    </Section>
  );
}

function RegisterForm({ settings }: { settings: Settings }) {
  const [name, setName] = useState(settings.register.name);
  const [number, setNumber] = useState(String(settings.register.number));
  const [errors, setErrors] = useState<{ name?: string; number?: string }>({});
  const { busy, save, feedback } = useSave();

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const e: typeof errors = {};
    if (!name.trim() || name.trim().length > 40) e.name = 'Use 1 to 40 characters.';
    const n = Number(number);
    if (!/^\d{1,2}$/.test(number.trim()) || n < 1 || n > 99)
      e.number = 'Use a number from 1 to 99.';
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    await save({ register: { name: name.trim(), number: n } }, 'Register saved.');
  }

  return (
    <Section title="Register">
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
        <TextField
          label="Register name"
          value={name}
          error={errors.name}
          onChange={(e) => setName(e.target.value)}
        />
        <TextField
          label="Register number"
          inputMode="numeric"
          value={number}
          error={errors.number}
          onChange={(e) => setNumber(e.target.value)}
        />
        {feedback}
        <div>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save register'}
          </Button>
        </div>
      </form>
    </Section>
  );
}

function IdleForm({
  minutes,
  allowed,
  requesterId,
}: {
  minutes: number;
  /** Without the permission the change needs a manager's approval (US3). */
  allowed: boolean;
  requesterId: string;
}) {
  const [value, setValue] = useState(String(minutes));
  const [error, setError] = useState<string | undefined>();
  const [asking, setAsking] = useState<number | null>(null);
  const { busy, save, feedback } = useSave();
  const saved = (n: number) => `The screen now locks after ${n} idle minutes.`;

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const n = Number(value);
    const issue =
      /^\d{1,2}$/.test(value.trim()) && n >= 1 && n <= 30 ? undefined : 'Use 1 to 30 minutes.';
    setError(issue);
    if (issue) return;
    if (!allowed) {
      setAsking(n);
      return;
    }
    await save({ idleLockMinutes: n }, saved(n));
  }

  if (asking !== null) {
    return (
      <Section title="Idle lock">
        <AskManager
          operation="settings.update"
          target="setting:idle_lock_minutes"
          payload={{ idleLockMinutes: asking }}
          what={`Change the idle lock to ${asking} minutes`}
          requesterId={requesterId}
          onApproved={(approvalId) => {
            setAsking(null);
            void save({ idleLockMinutes: asking, approvalId }, saved(asking));
          }}
          onCancelled={() => setAsking(null)}
        />
      </Section>
    );
  }

  return (
    <Section title="Idle lock">
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
        <TextField
          label="Lock the screen after this many idle minutes (1 to 30)"
          inputMode="numeric"
          value={value}
          error={error}
          onChange={(e) => setValue(e.target.value)}
          data-testid="idle-minutes"
        />
        {feedback}
        <div>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : allowed ? 'Save idle lock' : 'Ask a manager to save'}
          </Button>
        </div>
      </form>
    </Section>
  );
}

function OwnSecretForm({ me }: { me: SignedIn }) {
  const pin = me.user.secretKind === 'pin';
  const what = pin ? 'PIN' : 'password';
  const [v, setV] = useState({ current: '', next: '', confirm: '' });
  const [errors, setErrors] = useState<Partial<Record<keyof typeof v, string>>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [intent] = useState(() => new Intent());

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const e: typeof errors = {};
    if (!v.current) e.current = `Enter your current ${what}.`;
    const issue = secretIssue(me.user.role, '', v.next);
    if (issue) e.next = issue;
    else if (v.confirm !== v.next) e.confirm = `The new ${what}s do not match.`;
    setErrors(e);
    setMessage(null);
    if (Object.keys(e).length > 0) return;
    setBusy(true);
    const r = await intent.send('auth.changeOwnSecret', { current: v.current, next: v.next });
    setBusy(false);
    if (r.ok) setV({ current: '', next: '', confirm: '' });
    setMessage(
      r.ok
        ? { ok: true, text: `Your ${what} was changed.` }
        : { ok: false, text: errorText(r.error) },
    );
  }

  const set = (key: keyof typeof v, label: string) => (
    <TextField
      label={label}
      type="password"
      inputMode={pin ? 'numeric' : 'text'}
      autoComplete={key === 'current' ? 'current-password' : 'new-password'}
      value={v[key]}
      error={errors[key]}
      onChange={(e) => setV((o) => ({ ...o, [key]: e.target.value }))}
    />
  );

  return (
    <Section title={`My ${what}`}>
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
        {set('current', `Current ${what}`)}
        {set('next', pin ? 'New PIN (4 to 6 digits)' : 'New password (at least 8 characters)')}
        {set('confirm', `Type the new ${what} again`)}
        {message &&
          (message.ok ? <p role="status">{message.text}</p> : <Message>{message.text}</Message>)}
        <div>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : `Change my ${what}`}
          </Button>
        </div>
      </form>
    </Section>
  );
}

function TrainingSection({ onOpened }: { onOpened: () => void }) {
  const [intent] = useState(() => new Intent());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function open() {
    setBusy(true);
    const r = await intent.send('setup.openTraining', {});
    setBusy(false);
    if (r.ok) onOpened();
    else setError(errorText(r.error));
  }

  return (
    <Section title="Training store">
      <p>
        Practice with demo accounts and demo data. Nothing there touches this store. You are signed
        out here, and closing the app returns to this store.
      </p>
      {error && <Message>{error}</Message>}
      <div>
        <Button variant="secondary" disabled={busy} onClick={() => void open()}>
          {busy ? 'Opening…' : 'Open the training store'}
        </Button>
      </div>
    </Section>
  );
}
