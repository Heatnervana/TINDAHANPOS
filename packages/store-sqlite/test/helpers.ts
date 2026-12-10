import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';

const dirs: string[] = [];
const cleanups: Array<() => void> = [];

afterEach(() => {
  // Close databases first: Windows cannot delete a folder while a file in it is open.
  for (const fn of cleanups.splice(0).reverse()) {
    try {
      fn();
    } catch {
      // already closed
    }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A fresh temporary folder (with a space in its name, like real Windows paths). */
export function tempDir(): string {
  const d = mkdtempSync(path.join(tmpdir(), 'tindahanpos test '));
  dirs.push(d);
  return d;
}

/** Runs `fn` after the test, before its temp folders are removed (e.g. `() => db.close()`). */
export function onCleanup(fn: () => void): void {
  cleanups.push(fn);
}
