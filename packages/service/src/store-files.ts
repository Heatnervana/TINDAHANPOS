// Where stores live on disk (architecture §7) and the machine.json commit point (research R-4).
//   <root>\stores\<storeId>\store.db     real stores
//   <root>\training\<id>\store.db        the training store (research R-12)
//   <root>\config\machine.json           { activeStoreId }: written last, so it is the commit point
// A `.pending-*` folder is a store still being built. It is never opened and is deleted at start.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { isUuidV7 } from '@tindahanpos/contracts';

export const STORE_FILE = 'store.db';
export const PENDING_PREFIX = '.pending-';

export const storesDir = (root: string) => path.join(root, 'stores');
export const trainingDir = (root: string) => path.join(root, 'training');
export const machineConfigFile = (root: string) => path.join(root, 'config', 'machine.json');
export const realStoreFile = (root: string, storeId: string) =>
  path.join(storesDir(root), storeId, STORE_FILE);
export const trainingStoreFile = (root: string, storeId: string) =>
  path.join(trainingDir(root), storeId, STORE_FILE);

export interface MachineConfig {
  activeStoreId: string;
}

export class MachineConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MachineConfigError';
  }
}

export const machineConfigExists = (root: string) => existsSync(machineConfigFile(root));

/** null when this PC has no store yet; throws MachineConfigError when the file is unreadable. */
export function readMachineConfig(root: string): MachineConfig | null {
  let text: string;
  try {
    text = readFileSync(machineConfigFile(root), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new MachineConfigError(
      `machine.json cannot be read (${(e as NodeJS.ErrnoException).code ?? 'error'})`,
    );
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new MachineConfigError('machine.json is not valid JSON');
  }
  const id = (value as { activeStoreId?: unknown } | null)?.activeStoreId;
  if (!isUuidV7(id)) throw new MachineConfigError('machine.json has no valid activeStoreId');
  return { activeStoreId: id };
}

/** Write to a temp file, flush, then rename over the target: a reader sees the old or the new file. */
export function writeMachineConfig(root: string, config: MachineConfig): void {
  const file = machineConfigFile(root);
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, { flush: true });
  renameSync(tmp, file);
}

/** Deletes leftover `.pending-*` folders (a setup or training build that never finished). */
export function cleanPending(root: string): string[] {
  const removed: string[] = [];
  for (const dir of [storesDir(root), trainingDir(root)]) {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names.filter((n) => n.startsWith(PENDING_PREFIX))) {
      rmSync(path.join(dir, name), { recursive: true, force: true, maxRetries: 3 });
      removed.push(name);
    }
  }
  return removed;
}

/** Store folders under `dir` (pending folders excluded), oldest id first. */
export function storeFolders(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((n) => isUuidV7(n) && existsSync(path.join(dir, n, STORE_FILE)))
      .sort();
  } catch {
    return [];
  }
}
