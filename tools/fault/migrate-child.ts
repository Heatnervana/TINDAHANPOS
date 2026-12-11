// Child process for the migration fault harness (T044). Runs the startup sequence on <store file>
// and hard-kills itself when it reaches <killAt> (an upgrade step), or runs to the end when
// killAt = none. Free space is reported as plenty: the disk margin has its own tests.
import { appendFileSync } from 'node:fs';
import { systemClock } from '@tindahanpos/domain';
import { startStore, type UpgradeStep } from '@tindahanpos/service';

const [file, killAt, markers] = process.argv.slice(2) as [string, UpgradeStep | 'none', string];
const mark = (what: string) => appendFileSync(markers, `${what} ${Date.now()}\n`);
mark('start');
process.stdout.write('started\n'); // the parent times random kills from here

const outcome = await startStore(file, {
  kind: 'real',
  appVersion: '0.0.0-fault',
  clock: systemClock,
  freeBytes: () => 1024 ** 4,
  onStep: (step) => {
    mark(step);
    // TerminateProcess on Windows: no exit handlers, no flushing, like a crash.
    if (step === killAt) process.kill(process.pid, 'SIGKILL');
  },
});
if (outcome.kind === 'ready') outcome.db.close();
process.stdout.write(`${outcome.kind === 'ready' ? 'completed' : `outcome ${outcome.kind}`}\n`);
