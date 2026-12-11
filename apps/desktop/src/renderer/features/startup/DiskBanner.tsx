// T050a / AC-606: a persistent full-width banner while free disk space is below a margin, on every
// screen. Warning (DESIGN.md `warning-soft`, a degraded state): sales still work. Critical
// (`danger-soft`): the service refuses new writes until space is freed.
export function DiskBanner({ state }: { state: 'ok' | 'warning' | 'critical' }) {
  if (state === 'ok') return null;
  const critical = state === 'critical';
  return (
    <div
      className={`w-full px-6 py-2 text-center font-semibold ${
        critical ? 'bg-danger-soft text-danger-soft-ink' : 'bg-warning-soft text-warning-soft-ink'
      }`}
      role="alert"
      data-testid="disk-banner"
      data-state={state}
    >
      {critical
        ? 'The disk is almost full. Saving is stopped until you free some space on this PC.'
        : 'The disk is getting full. Free some space on this PC soon.'}
    </div>
  );
}
