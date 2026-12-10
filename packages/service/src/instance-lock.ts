// Machine-wide single instance (research R-8, AC-605). Electron's requestSingleInstanceLock() only
// covers one Windows user, so the service also owns a named pipe derived from the data folder.
// Pipe names are machine-wide (not per Windows session), only the first listener can create one, and
// the OS removes it when the process dies, so a crash never leaves a stale lock.
// Why not a file lock: Node cannot open a file with an exclusive Windows share mode, and an SQLite
// exclusive lock held by a process that has a parent IPC channel did not block other processes on the
// dev PC (evidence: specs/001-store-foundation/evidence/phase2.md). The pipe was tested in all cases.
// `<dataDir>\instance.lock` keeps the holder record (PID, Windows user, start time) for the message.
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export interface InstanceHolder {
  pid: number;
  user: string;
  startedUtc: string;
}

export type InstanceLockResult =
  { ok: true; release: () => Promise<void> } | { ok: false; holder: InstanceHolder | null };

/** The folder's real path, so every spelling (junction, 8.3 name, case, trailing slash) gets one lock. */
function canonicalDir(dataDir: string): string {
  try {
    return realpathSync.native(dataDir).toLowerCase();
  } catch {
    return path.resolve(dataDir).toLowerCase(); // not created yet: the host creates it before locking
  }
}

export function instancePipeName(dataDir: string): string {
  const key = createHash('sha256').update(canonicalDir(dataDir)).digest('hex').slice(0, 16);
  return `\\\\.\\pipe\\TindahanPOS-instance-${key}`;
}

export async function acquireInstanceLock(
  dataDir: string,
  holder: InstanceHolder,
): Promise<InstanceLockResult> {
  const server = net.createServer((socket) => socket.end());
  const outcome = await new Promise<'held' | 'busy'>((resolve, reject) => {
    server.once('error', (e: NodeJS.ErrnoException) => {
      if (e.code === 'EADDRINUSE' || e.code === 'EACCES') resolve('busy');
      else reject(e);
    });
    server.listen(instancePipeName(dataDir), () => resolve('held'));
  });
  const file = path.join(dataDir, 'instance.lock');
  if (outcome === 'busy') return { ok: false, holder: readHolder(file) };
  try {
    writeFileSync(file, `${JSON.stringify(holder)}\n`);
  } catch {
    // The record is diagnostic only; the pipe is the lock.
  }
  server.unref(); // the lock must not keep the process alive on its own
  return { ok: true, release: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

function readHolder(file: string): InstanceHolder | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as InstanceHolder;
  } catch {
    return null;
  }
}
