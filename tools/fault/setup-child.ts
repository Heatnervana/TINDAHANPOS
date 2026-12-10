// Child process for the setup fault harness (T027). Runs one first-run setup against <root> and
// hard-kills itself when it reaches <killAt> (an R-4 step), or runs to the end when killAt = none.
import { appendFileSync } from 'node:fs';
import { newUuidV7 } from '@tindahanpos/contracts';
import { systemClock } from '@tindahanpos/domain';
import { createStore, type BuildStep } from '@tindahanpos/service';

const [root, killAt, markers] = process.argv.slice(2) as [string, BuildStep | 'none', string];
const mark = (what: string) => appendFileSync(markers, `${what} ${Date.now()}\n`);
mark('start');
process.stdout.write('started\n'); // the parent times random kills from here

createStore(
  {
    root,
    appVersion: '0.0.0-fault',
    clock: systemClock,
    onStep: (step) => {
      mark(step);
      // TerminateProcess on Windows: no exit handlers, no flushing, like a crash.
      if (step === killAt) process.kill(process.pid, 'SIGKILL');
    },
  },
  newUuidV7(),
  {
    business: { name: 'Fault Store', address: 'Synthetic address' },
    register: { name: 'Counter 1', number: 1 },
    owner: { displayName: 'Fault Owner', username: 'faultowner', password: 'fault-owner-pass' },
  },
);
process.stdout.write('completed\n');
