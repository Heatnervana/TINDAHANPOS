// T042: the PIN pad (cashiers) and the password field (owners and managers). Typing works for both;
// the pad's buttons are for touch screens and are skipped by Tab, so the keyboard path stays short.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { UserSummary } from '../../lib/pos.ts';
import { Button, TextField } from '../../ui/controls.tsx';

const PAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export function SecretEntry({
  user,
  busy,
  error,
  submitLabel,
  onSubmit,
  onBack,
  backLabel = 'Back',
}: {
  user: UserSummary;
  busy: boolean;
  error: string | null;
  submitLabel: string;
  onSubmit: (secret: string) => void;
  onBack?: () => void;
  backLabel?: string;
}) {
  const [secret, setSecret] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const pin = user.secretKind === 'pin';

  // The parent remounts this (a new `key`) for a new person or after a refused attempt, so every
  // try starts from an empty, focused field.
  useEffect(() => field.current?.focus(), []);

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (secret.length > 0 && !busy) onSubmit(secret);
  };
  // Every pad key leaves focus in the field (review a11y-9): typing and Enter keep working.
  const pad = (change: (s: string) => string) => {
    setSecret(change);
    field.current?.focus();
  };
  const press = (digit: string) => pad((s) => (s.length < 6 ? s + digit : s));

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && onBack) {
          e.preventDefault();
          onBack();
        }
      }}
      noValidate
    >
      <TextField
        label={pin ? `PIN for ${user.displayName}` : `Password for ${user.displayName}`}
        type="password"
        inputMode={pin ? 'numeric' : 'text'}
        autoComplete={pin ? 'off' : 'current-password'}
        maxLength={pin ? 6 : 128}
        inputRef={field}
        value={secret}
        onChange={(e) => setSecret(pin ? e.target.value.replace(/\D/g, '') : e.target.value)}
        error={error ?? undefined}
        data-testid="secret"
      />
      {pin && (
        <div className="grid w-64 grid-cols-3 gap-2" aria-hidden="true">
          {PAD.map((d) => (
            <PadKey key={d} label={d} onPress={() => press(d)} />
          ))}
          <PadKey label="Clear" onPress={() => pad(() => '')} />
          <PadKey label="0" onPress={() => press('0')} />
          <PadKey label="Del" onPress={() => pad((s) => s.slice(0, -1))} />
        </div>
      )}
      <div className="flex gap-3">
        <Button type="submit" disabled={busy || secret.length === 0} data-testid="secret-submit">
          {busy ? 'Checking…' : submitLabel}
        </Button>
        {onBack && (
          <Button variant="secondary" onClick={onBack}>
            {backLabel}
          </Button>
        )}
      </div>
    </form>
  );
}

function PadKey({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPress}
      className="h-14 rounded-control border border-rule bg-paper-2 text-heading font-semibold text-ink tabular-nums hover:bg-paper-3"
    >
      {label}
    </button>
  );
}
