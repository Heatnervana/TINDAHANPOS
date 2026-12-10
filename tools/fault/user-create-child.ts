// Child process for the user-create fault harness (T027a). Opens the store at <root>, signs the owner
// in, then runs one user.create with <opId> and hard-kills itself at <killAt>:
//   user      right after the app_user row is written (inside the transaction)
//   audit     right after the user.created audit entry (inside the transaction)
//   result    right after the operation_result row, the last write before COMMIT
//   committed right after the command returned (after COMMIT)
//   none      runs to the end
// The kill points are TEMP triggers on this connection only: nothing is added to the store file.
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { newUuidV7 } from '@tindahanpos/contracts';
import { systemClock } from '@tindahanpos/domain';
import { createStoreRuntime, readMachineConfig } from '@tindahanpos/service';
import { openStore } from '@tindahanpos/store-sqlite';

type KillAt = 'user' | 'audit' | 'result' | 'committed' | 'none';
const [root, killAt, opId, markers, ownerPassword] = process.argv.slice(2) as [
  string,
  KillAt,
  string,
  string,
  string,
];
const mark = (what: string) => appendFileSync(markers, `${what} ${Date.now()}\n`);
mark('start');
process.stdout.write('started\n'); // the parent times random kills from here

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
  user: 'AFTER INSERT ON app_user',
  audit: "AFTER INSERT ON audit_entry WHEN NEW.event = 'user.created'",
  result: "AFTER INSERT ON operation_result WHEN NEW.type = 'user.create'",
};
if (triggers[killAt]) {
  db.exec(`CREATE TEMP TRIGGER fault_point ${triggers[killAt]} BEGIN SELECT fault_kill(); END;`);
}

const runtime = createStoreRuntime({
  db,
  kind: 'real',
  deps: { root, appVersion: '0.0.0-fault', clock: systemClock },
});
const send = (request: Record<string, unknown>) =>
  runtime.dispatch({ v: 1, ...request }, { webContentsId: 1 }) as {
    status: string;
    result?: { session?: { token: string } };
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

const res = send({
  opId,
  type: 'user.create',
  session: token,
  payload: {
    displayName: 'Fault Cashier',
    username: 'faultcashier',
    role: 'cashier',
    secret: '2580',
  },
});
mark('returned');
if (killAt === 'committed') die();
if (res.status !== 'ok') throw new Error(`user.create failed: ${JSON.stringify(res)}`);
process.stdout.write('completed\n');
