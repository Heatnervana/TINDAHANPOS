// AC-101 / AC-104: the first screen on a PC with no store.
import { useEffect, useRef, useState } from 'react';
import { errorText, Intent, type Outcome } from '../../lib/pos.ts';
import { Button, Message, Screen } from '../../ui/controls.tsx';
import type { DemoAccount } from './types.ts';

export function Welcome({
  onSetUp,
  onTrainingOpened,
}: {
  onSetUp: () => void;
  onTrainingOpened: (accounts: DemoAccount[]) => void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  const [intent] = useState(() => new Intent());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => first.current?.focus(), []);

  async function openTraining() {
    setBusy(true);
    setError(null);
    const r: Outcome<{ demoAccounts: DemoAccount[] }> = await intent.send('setup.openTraining', {});
    setBusy(false);
    if (r.ok) onTrainingOpened(r.result.demoAccounts);
    else setError(errorText(r.error));
  }

  return (
    <Screen title="Welcome to TindahanPOS">
      <p>
        This PC has no store yet. Set up your store to start selling, or try the training store
        first.
      </p>
      <div className="flex flex-col gap-3 sm:flex-row">
        <Button ref={first} onClick={onSetUp} data-testid="start-setup">
          Set up my store
        </Button>
        <Button
          variant="secondary"
          onClick={() => void openTraining()}
          disabled={busy}
          data-testid="open-training"
        >
          {busy ? 'Opening the training store…' : 'Try the training store'}
        </Button>
      </div>
      <p className="text-label text-muted">
        The training store uses demo accounts and made-up sales. It never mixes with your real
        store.
      </p>
      {error && <Message>{error}</Message>}
    </Screen>
  );
}
