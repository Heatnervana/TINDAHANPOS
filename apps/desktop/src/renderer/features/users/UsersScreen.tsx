// T042 / AC-201, AC-205, AC-206: people and their roles. The owner adds, edits, turns off and on, and
// resets secrets; a manager resets cashier PINs only. The service checks every one of these again.
import { displayName as displayNameRule, username as usernameRule } from '@tindahanpos/contracts';
import { secretIssue, secretKindOf } from '@tindahanpos/domain';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  errorText,
  Intent,
  query,
  ROLE_TEXT,
  type Role,
  type SignedIn,
  type UserSummary,
} from '../../lib/pos.ts';
import { Button, Message, Screen, TextField } from '../../ui/controls.tsx';

interface Person extends UserSummary {
  username?: string;
  active: boolean;
}

type Panel =
  | { kind: 'none' }
  | { kind: 'add' }
  | { kind: 'edit'; person: Person }
  | { kind: 'reset'; person: Person };

const firstIssue = (r: { success: boolean; error?: { issues: Array<{ message: string }> } }) =>
  r.success ? undefined : (r.error?.issues[0]?.message ?? 'Check this value.');

/** What changed about the signed-in person when they edited themselves. */
export interface MeChange {
  displayName?: string;
  role?: Role;
}

export function UsersScreen({
  me,
  onMeChanged,
}: {
  me: SignedIn;
  /** The service reads the role on every request; the window updates its menus to match. */
  onMeChanged: (change: MeChange) => void;
}) {
  const owner = me.permissions.includes('user.manage');
  const [people, setPeople] = useState<Person[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [panel, setPanel] = useState<Panel>({ kind: 'none' });
  const [done, setDone] = useState<string | null>(null);

  // A panel opens from a button; when it closes, focus goes back there (review a11y-6). "Add a
  // person" is hidden while its panel is open, so it is found again by its test id.
  const opener = useRef<HTMLElement | null>(null);
  const open = (next: Panel) => {
    opener.current = document.activeElement as HTMLElement | null;
    setPanel(next);
  };
  useEffect(() => {
    if (panel.kind !== 'none' || !opener.current) return;
    const to = opener.current.isConnected
      ? opener.current
      : document.querySelector<HTMLElement>('[data-testid="add-user"]');
    opener.current = null;
    to?.focus();
  }, [panel]);

  useEffect(() => {
    let live = true;
    const load = owner
      ? query<Array<Person & { username: string }>>('user.list')
      : query<UserSummary[]>('auth.listUsers').then((r) =>
          r.ok
            ? {
                ok: true as const,
                result: r.result
                  .filter((u) => u.role === 'cashier')
                  .map((u) => ({ ...u, active: true })),
              }
            : r,
        );
    void load.then((r) => {
      if (!live) return;
      if (r.ok) {
        setPeople(r.result);
        setLoadError(null);
      } else setLoadError(errorText(r.error));
    });
    return () => {
      live = false;
    };
  }, [owner, reload]);

  const finish = (text: string) => {
    setPanel({ kind: 'none' });
    setDone(text);
    setReload((n) => n + 1);
  };

  return (
    <Screen title={owner ? 'People' : 'Cashier PINs'} wide>
      <p role="status" data-testid="users-done" className={done ? '' : 'sr-only'}>
        {done ?? ''}
      </p>
      {owner && panel.kind === 'none' && (
        <div>
          <Button onClick={() => open({ kind: 'add' })} data-testid="add-user">
            Add a person
          </Button>
        </div>
      )}
      {panel.kind === 'add' && (
        <AddPerson onCancel={() => setPanel({ kind: 'none' })} onDone={finish} />
      )}
      {panel.kind === 'edit' && (
        <EditPerson
          person={panel.person}
          onCancel={() => setPanel({ kind: 'none' })}
          onDone={(text, change) => {
            if (panel.person.userId === me.user.userId) onMeChanged(change);
            finish(text);
          }}
        />
      )}
      {panel.kind === 'reset' && (
        <ResetSecret
          person={panel.person}
          onCancel={() => setPanel({ kind: 'none' })}
          onDone={finish}
        />
      )}
      {loadError && (
        <div className="flex flex-col items-start gap-3">
          <Message>{loadError}</Message>
          <Button variant="secondary" onClick={() => setReload((n) => n + 1)}>
            Try again
          </Button>
        </div>
      )}
      {!people && !loadError && <div className="h-28 rounded-well bg-paper-2" aria-busy="true" />}
      {people && people.length === 0 && <p>No cashiers yet. The owner adds them here.</p>}
      {people && people.length > 0 && (
        <ul className="flex flex-col border-t border-ink" aria-label="People">
          {people.map((p) => (
            <li
              key={p.userId}
              className="flex flex-wrap items-center justify-between gap-3 border-b border-rule px-1 py-3"
              data-testid="person-row"
            >
              <span>
                <span
                  className={`font-semibold ${p.active ? 'text-ink' : 'text-muted line-through'}`}
                >
                  {p.displayName}
                </span>{' '}
                <span className="text-label text-muted">
                  {ROLE_TEXT[p.role]}
                  {p.username ? ` · ${p.username}` : ''}
                  {p.active ? '' : ' · turned off'}
                </span>
              </span>
              <span className="flex gap-2">
                {owner && p.active && (
                  <Button variant="secondary" onClick={() => open({ kind: 'edit', person: p })}>
                    Edit<span className="sr-only"> {p.displayName}</span>
                  </Button>
                )}
                {p.active && (
                  <Button variant="secondary" onClick={() => open({ kind: 'reset', person: p })}>
                    {p.secretKind === 'pin' ? 'Reset PIN' : 'Reset password'}
                    <span className="sr-only"> for {p.displayName}</span>
                  </Button>
                )}
                {owner && p.userId !== me.user.userId && (
                  <ActiveToggle person={p} onDone={finish} />
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 rounded-well border border-rule p-4" aria-label={title}>
      <h2 className="text-body font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

function AddPerson({ onCancel, onDone }: { onCancel: () => void; onDone: (t: string) => void }) {
  const [v, setV] = useState({
    displayName: '',
    username: '',
    role: 'cashier' as Role,
    secret: '',
    confirm: '',
  });
  const [errors, setErrors] = useState<Partial<Record<keyof typeof v, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [intent] = useState(() => new Intent());
  const pin = secretKindOf(v.role) === 'pin';

  useEffect(() => {
    if (Object.keys(errors).length > 0)
      document.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const e: typeof errors = {};
    const name = firstIssue(displayNameRule.safeParse(v.displayName));
    if (name) e.displayName = name;
    const user = firstIssue(usernameRule.safeParse(v.username));
    if (user) e.username = user;
    const secret = secretIssue(v.role, v.username, v.secret);
    if (secret) e.secret = secret;
    else if (v.confirm !== v.secret)
      e.confirm = pin ? 'The PINs do not match.' : 'The passwords do not match.';
    setErrors(e);
    setFormError(null);
    if (Object.keys(e).length > 0) return;
    setBusy(true);
    const r = await intent.send<{ userId: string }>('user.create', {
      displayName: v.displayName,
      username: v.username,
      role: v.role,
      secret: v.secret,
    });
    setBusy(false);
    if (r.ok) onDone(`${v.displayName.trim()} can now sign in.`);
    else setFormError(errorText(r.error));
  }

  const set = (key: keyof typeof v) => ({
    value: v[key],
    error: errors[key],
    onChange: (ev: { target: { value: string } }) =>
      setV((o) => ({ ...o, [key]: ev.target.value })),
  });

  return (
    <Panel title="Add a person">
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
        <TextField label="Name" autoFocus maxLength={60} {...set('displayName')} />
        <TextField label="Username" autoComplete="off" {...set('username')} />
        <div className="flex flex-col gap-1">
          <label htmlFor="new-role" className="text-label text-muted">
            Role
          </label>
          <select
            id="new-role"
            className="h-10 rounded-control border border-field bg-paper px-3 text-ink"
            value={v.role}
            onChange={(e) =>
              setV((o) => ({ ...o, role: e.target.value as Role, secret: '', confirm: '' }))
            }
          >
            <option value="cashier">Cashier (signs in with a PIN)</option>
            <option value="manager">Manager (password)</option>
            <option value="owner">Owner (password)</option>
          </select>
        </div>
        <TextField
          label={pin ? 'PIN (4 to 6 digits)' : 'Password (at least 8 characters)'}
          type="password"
          inputMode={pin ? 'numeric' : 'text'}
          autoComplete="new-password"
          {...set('secret')}
        />
        <TextField
          label={pin ? 'Type the PIN again' : 'Type the password again'}
          type="password"
          inputMode={pin ? 'numeric' : 'text'}
          autoComplete="new-password"
          {...set('confirm')}
        />
        {formError && <Message>{formError}</Message>}
        <div className="flex gap-3">
          <Button type="submit" disabled={busy} data-testid="add-user-submit">
            {busy ? 'Saving…' : 'Add'}
          </Button>
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function EditPerson({
  person,
  onCancel,
  onDone,
}: {
  person: Person;
  onCancel: () => void;
  onDone: (t: string, change: MeChange) => void;
}) {
  const [name, setName] = useState(person.displayName);
  const [role, setRole] = useState<Role>(person.role);
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [intent] = useState(() => new Intent());
  // A PIN account cannot become a password account (or back): that needs a new account.
  const roles: Role[] = person.role === 'cashier' ? ['cashier'] : ['manager', 'owner'];

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const issue = firstIssue(displayNameRule.safeParse(name));
    setError(issue);
    setFormError(null);
    if (issue) return;
    const changes: MeChange = {
      ...(name.trim() !== person.displayName ? { displayName: name.trim() } : {}),
      ...(role !== person.role ? { role } : {}),
    };
    if (Object.keys(changes).length === 0) return onCancel();
    setBusy(true);
    const r = await intent.send('user.update', { userId: person.userId, ...changes });
    setBusy(false);
    if (r.ok) onDone(`${name.trim()} was updated.`, changes);
    else setFormError(errorText(r.error));
  }

  return (
    <Panel title={`Edit ${person.displayName}`}>
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
        <TextField
          label="Name"
          autoFocus
          maxLength={60}
          value={name}
          error={error}
          onChange={(e) => setName(e.target.value)}
        />
        {roles.length > 1 && (
          <div className="flex flex-col gap-1">
            <label htmlFor="edit-role" className="text-label text-muted">
              Role
            </label>
            <select
              id="edit-role"
              className="h-10 rounded-control border border-field bg-paper px-3 text-ink"
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
            >
              {roles.map((r) => (
                <option key={r} value={r}>
                  {ROLE_TEXT[r]}
                </option>
              ))}
            </select>
          </div>
        )}
        {formError && <Message>{formError}</Message>}
        <div className="flex gap-3">
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function ResetSecret({
  person,
  onCancel,
  onDone,
}: {
  person: Person;
  onCancel: () => void;
  onDone: (t: string) => void;
}) {
  const pin = person.secretKind === 'pin';
  const [secret, setSecret] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ secret?: string; confirm?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [intent] = useState(() => new Intent());

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const issue = secretIssue(person.role, person.username ?? '', secret);
    const e = issue
      ? { secret: issue }
      : confirm !== secret
        ? { confirm: 'They do not match.' }
        : {};
    setErrors(e);
    setFormError(null);
    if (Object.keys(e).length > 0) return;
    setBusy(true);
    const r = await intent.send('user.resetSecret', { userId: person.userId, newSecret: secret });
    setBusy(false);
    if (r.ok) onDone(`${person.displayName} signs in with the new ${pin ? 'PIN' : 'password'}.`);
    else setFormError(errorText(r.error));
  }

  return (
    <Panel title={`${pin ? 'New PIN' : 'New password'} for ${person.displayName}`}>
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
        <p className="text-label text-muted">
          If {person.displayName} is signed in somewhere, that session ends.
        </p>
        <TextField
          label={pin ? 'New PIN (4 to 6 digits)' : 'New password (at least 8 characters)'}
          type="password"
          inputMode={pin ? 'numeric' : 'text'}
          autoComplete="new-password"
          autoFocus
          value={secret}
          error={errors.secret}
          onChange={(e) => setSecret(e.target.value)}
        />
        <TextField
          label="Type it again"
          type="password"
          inputMode={pin ? 'numeric' : 'text'}
          autoComplete="new-password"
          value={confirm}
          error={errors.confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        {formError && <Message>{formError}</Message>}
        <div className="flex gap-3">
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function ActiveToggle({ person, onDone }: { person: Person; onDone: (t: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [intent] = useState(() => new Intent());

  async function toggle() {
    const r = await intent.send('user.setActive', {
      userId: person.userId,
      active: !person.active,
    });
    if (r.ok) {
      setConfirming(false);
      onDone(
        person.active
          ? `${person.displayName} is turned off and can no longer sign in.`
          : `${person.displayName} can sign in again.`,
      );
    } else setError(errorText(r.error));
  }

  if (!person.active) {
    return (
      <Button variant="secondary" onClick={() => void toggle()}>
        Turn on<span className="sr-only"> {person.displayName}</span>
      </Button>
    );
  }
  if (!confirming) {
    return (
      <Button variant="secondary" onClick={() => setConfirming(true)}>
        Turn off<span className="sr-only"> {person.displayName}</span>
      </Button>
    );
  }
  return (
    <span className="flex flex-col gap-2">
      <span className="flex gap-2">
        <Button onClick={() => void toggle()} autoFocus>
          Turn off {person.displayName}
        </Button>
        <Button variant="secondary" onClick={() => setConfirming(false)}>
          Keep
        </Button>
      </span>
      {error && <Message>{error}</Message>}
    </span>
  );
}
