// AC-102: the one-time recovery code, with the instruction to keep it offline.
import { useEffect, useRef, useState } from 'react';
import { Button, Screen } from '../../ui/controls.tsx';

const SETUP_INTRO =
  'If the owner password is ever forgotten, this code lets you set a new one. Write it on paper and keep it somewhere safe, away from this PC. Do not save it on the computer or a phone.';

export function RecoveryCode({
  code,
  onDone,
  title = 'Write down your recovery code',
  intro = SETUP_INTRO,
}: {
  code: string;
  onDone: () => void;
  title?: string;
  intro?: string;
}) {
  const [saved, setSaved] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <Screen title={title}>
      <p>{intro}</p>
      {/* Screen readers get the code one character at a time; the paragraph role may not be named
          with aria-label (review a11y-10). */}
      <div className="rounded-well border border-rule bg-paper-2 px-4 py-5 text-center">
        <span className="sr-only">Recovery code: {code.split('').join(' ')}</span>
        <span
          aria-hidden="true"
          className="font-[Consolas,monospace] text-[28px] font-semibold tabular-nums text-ink"
          data-testid="recovery-code"
        >
          {code}
        </span>
      </div>
      <p className="text-label text-muted">It is shown only this once.</p>
      <label className="flex items-start gap-3">
        <input
          ref={box}
          type="checkbox"
          className="mt-1 h-5 w-5 accent-accent"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
          data-testid="recovery-saved"
        />
        <span>I have written down the recovery code and will keep it somewhere safe.</span>
      </label>
      <div>
        <Button onClick={onDone} disabled={!saved} data-testid="recovery-done">
          Continue
        </Button>
      </div>
    </Screen>
  );
}
