// AC-104 / DESIGN.md: a persistent full-width banner in the training colour, shown on every screen
// while the training store is open. The colour is used nowhere else.
export function TrainingBanner() {
  return (
    <div
      className="w-full bg-training px-6 py-2 text-center font-semibold text-ink"
      role="note"
      aria-label="Training store"
      data-testid="training-banner"
    >
      TRAINING – not real sales
    </div>
  );
}
