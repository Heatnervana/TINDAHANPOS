// Child process for the sale and print fault harnesses (S2/T021, T029; research R-214). Opens the store
// at <root>, signs the owner in and sends one sale.complete with <opId>, then hard-kills itself at
// <killAt>:
//   number    right after the sale number was taken (UPDATE sale_series, inside the transaction)
//   lines     right after the first sale line (inside the transaction)
//   job       right after the print job row (inside the transaction)
//   result    right after the operation_result row, the last write before COMMIT
//   committed right after the command returned (after COMMIT)
//   printing  inside the printer, after the job was claimed as printing (its own commit)
//   none      runs to the end, printing to a printer that answers "printed"
// The kill points are TEMP triggers on this connection only: nothing is added to the store file.
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { newUuidV7 } from '@tindahanpos/contracts';
import { systemClock } from '@tindahanpos/domain';
import { createStoreRuntime, readMachineConfig } from '@tindahanpos/service';
import { openStore } from '@tindahanpos/store-sqlite';
import { salePayload } from './sale-payload.ts';

type KillAt = 'number' | 'lines' | 'job' | 'result' | 'committed' | 'printing' | 'none';
const [root, killAt, opId, markers, ownerPassword] = process.argv.slice(2) as [
  string,
  KillAt,
  string,
  string,
  string,
];
const mark = (what: string) => appendFileSync(markers, `${what} ${Date.now()}\n`);
mark('start');
process.stdout.write('started\n');

// TerminateProcess on Windows: no exit handlers, no flushing, like a crash.
const die = () => process.kill(process.pid, 'SIGKILL');

const active = readMachineConfig(root);
if (!active) throw new Error('no active store');
const db = openStore(path.join(root, 'stores', active.activeStoreId, 'store.db'));
db.function('fault_kill', () => {
  die();
  return null;
});
const triggers: Record<string, string> = {
  number: 'AFTER UPDATE ON sale_series',
  lines: 'AFTER INSERT ON sale_line',
  job: 'AFTER INSERT ON print_job',
  result: "AFTER INSERT ON operation_result WHEN NEW.type = 'sale.complete'",
};
if (triggers[killAt]) {
  db.exec(`CREATE TEMP TRIGGER fault_point ${triggers[killAt]} BEGIN SELECT fault_kill(); END;`);
}

const runtime = createStoreRuntime({
  db,
  kind: 'real',
  deps: { root, appVersion: '0.0.0-fault', clock: systemClock },
  printer: () => ({
    print: () => {
      mark('printing');
      if (killAt === 'printing') die();
      return Promise.resolve({ state: 'printed' as const });
    },
  }),
});
const send = (request: Record<string, unknown>) =>
  runtime.dispatch({ v: 1, ...request }, { webContentsId: 1 }) as {
    status: string;
    result?: { session?: { token: string }; saleNo?: number };
  };

const owner = db.prepare("SELECT user_id FROM app_user WHERE role = 'owner'").get() as {
  user_id: string;
};
const signIn = send({
  opId: newUuidV7(),
  type: 'auth.signIn',
  payload: { userId: owner.user_id, secret: ownerPassword },
});
const token = signIn.result?.session?.token;
if (!token) throw new Error(`sign-in failed: ${JSON.stringify(signIn)}`);
mark('signedIn');

const res = send({ opId, type: 'sale.complete', session: token, payload: salePayload(db) });
mark('returned');
if (killAt === 'committed') die();
if (res.status !== 'ok') throw new Error(`sale.complete failed: ${JSON.stringify(res)}`);
await runtime.printIdle();
mark('printed');
process.stdout.write('completed\n');
runtime.close();
db.close();
