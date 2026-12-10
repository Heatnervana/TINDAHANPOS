// Placeholder screen. Real screens (welcome, setup, sign-in, ...) arrive with the user stories (T033+).
// Phase 2 checkpoint: the window reaches the core service through app.status.
import { useEffect, useState } from 'react';

const MODE_TEXT: Record<string, string> = {
  noStore: 'No store set up yet',
  ready: 'Store ready',
  training: 'Training store',
  recovery: 'Recovery mode',
  upgradeFailed: 'Upgrade could not be completed',
};

export function App() {
  const [status, setStatus] = useState<{ mode: string | null; text: string }>({
    mode: null,
    text: 'Connecting to the store service…',
  });

  useEffect(() => {
    let live = true;
    void window.pos.invoke({ type: 'app.status', v: 1, payload: {} }).then((response) => {
      if (!live) return;
      if (response.status === 'ok') {
        const mode = (response.result as { mode: string }).mode;
        setStatus({ mode, text: MODE_TEXT[mode] ?? mode });
      } else {
        setStatus({
          mode: null,
          text: `The store service is not available (${response.error.code}).`,
        });
      }
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <main className="flex h-full flex-col items-center justify-center gap-2 bg-white font-sans text-neutral-900">
      <h1 className="text-2xl font-semibold">TindahanPOS</h1>
      <p
        className="text-sm text-neutral-600"
        data-testid="app-mode"
        data-mode={status.mode ?? ''}
        role="status"
      >
        {status.text}
      </p>
      <p className="text-xs tabular-nums text-neutral-500" data-testid="build-id">
        Build {window.pos.build.buildId}
      </p>
    </main>
  );
}
