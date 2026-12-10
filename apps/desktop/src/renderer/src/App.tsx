// Scaffold screen. Real screens (welcome, setup, sign-in, ...) arrive with the user stories.
export function App() {
  return (
    <main className="flex h-full flex-col items-center justify-center gap-2 bg-white font-sans text-neutral-900">
      <h1 className="text-2xl font-semibold">TindahanPOS</h1>
      <p className="text-sm text-neutral-600">Workspace scaffold. No store features yet.</p>
      <p className="text-xs tabular-nums text-neutral-500" data-testid="build-id">
        Build {window.pos.build.buildId}
      </p>
    </main>
  );
}
