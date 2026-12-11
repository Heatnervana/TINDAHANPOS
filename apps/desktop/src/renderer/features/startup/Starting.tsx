// Review 3: shown while the service opens the store. After an app update this includes the safety
// copy and the data update, which can take minutes on a large store; the owner must not cut power.
import { Screen } from '../../ui/controls.tsx';

export function Starting() {
  return (
    <Screen title="Opening the store">
      <div role="status" aria-busy="true" data-testid="starting" className="flex flex-col gap-4">
        <p>
          TindahanPOS is checking the store. After an app update it also makes a safety copy and
          updates the data, which can take a few minutes.
        </p>
        <p className="font-semibold">Do not turn off the PC or close TindahanPOS.</p>
      </div>
    </Screen>
  );
}
