// Child process for the backup fault harness (T061). Opens the store at <root>, signs the owner in,
// runs one backup.now with <opId> to <destDir>, and hard-kills itself at <killAt>:
//   copied    right after VACUUM INTO wrote the hidden partial file
//   verified  after the copy was checked and flushed, before it gets its final name
//   renamed   after the final name, before the command's transaction
//   recorded  right after the backup_record row (inside the transaction)
//   committed right after the command returned (after COMMIT)
//   none      runs to the end
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { newUuidV7 } from '@tindahanpos/contracts';
import { systemClock } from '@tindahanpos/domain';
import { createStoreRuntime, readMachineConfig } from '@tindahanpos/service';
import { openStore } from '@tindahanpos/store-sqlite';

type KillAt = 'copied' | 'verified' | 'renamed' | 'recorded' | 'committed' | 'none';
const [root, killAt, opId, destDir, markers, ownerPassword] = process.argv.slice(2) as [
  string,
  KillAt,
  string,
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
if (killAt === 'recorded') {
  db.exec(
    'CREATE TEMP TRIGGER fault_point AFTER INSERT ON backup_record BEGIN SELECT fault_kill(); END;',
  );
}

const runtime = createStoreRuntime({
  db,
  kind: 'real',
  deps: {
    root,
    appVersion: '0.0.0-fault',
    clock: systemClock,
    onBackupStep: (step) => {
      mark(step);
      if (step === killAt) die();
    },
  },
});
const send = (request: Record<string, unknown>) =>
  runtime.dispatch({ v: 1, ...request }, { webContentsId: 1 }) as {
    status: string;
    result?: { session?: { token: string } };
  };

const owner = db.prepare("SELECT user_id FROM app_user WHERE role = 'owner'").get() as {
  user_id: string;
};
const token = send({
  opId: newUuidV7(),
  type: 'auth.signIn',
  payload: { userId: owner.user_id, secret: ownerPassword },
}).result?.session?.token;
if (!token) throw new Error('sign-in failed');
mark('signedIn');

const res = send({
  opId,
  type: 'backup.now',
  session: token,
  payload: { destinationDir: destDir },
});
mark('returned');
if (killAt === 'committed') die();
if (res.status !== 'ok') throw new Error(`backup.now failed: ${JSON.stringify(res)}`);
process.stdout.write('completed\n');
