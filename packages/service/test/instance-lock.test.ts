// research R-8: one running instance per data folder on the PC, released by the OS when the holder dies.
import { fork } from 'node:child_process';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { acquireInstanceLock, instancePipeName } from '../src/index.ts';
import { tempDir } from './helpers.ts';

const holder = { pid: 1234, user: 'tester', startedUtc: '2026-12-10T00:00:00.000Z' };

describe('instance lock', () => {
  it('refuses a second holder and reports the first one', async () => {
    const dir = tempDir();
    const first = await acquireInstanceLock(dir, holder);
    expect(first.ok).toBe(true);
    expect(await acquireInstanceLock(dir, { ...holder, pid: 5678 })).toEqual({ ok: false, holder });
    if (first.ok) await first.release();
    const again = await acquireInstanceLock(dir, holder);
    expect(again.ok).toBe(true);
    if (again.ok) await again.release();
  });

  it('uses a separate lock per data folder', async () => {
    const a = await acquireInstanceLock(tempDir(), holder);
    const b = await acquireInstanceLock(tempDir(), holder);
    expect([a.ok, b.ok]).toEqual([true, true]);
    for (const l of [a, b]) if (l.ok) await l.release();
  });

  it('blocks other processes, including one with an IPC channel, and frees on kill', async () => {
    const dir = tempDir();
    const script = path.join(dir, 'hold.cjs');
    writeFileSync(
      script,
      `const s = require('node:net').createServer();
       s.listen(${JSON.stringify(instancePipeName(dir))}, () => process.send('held'));`,
    );
    const child = fork(script, { stdio: 'ignore' });
    await new Promise<void>((resolve) => child.once('message', () => resolve()));
    expect((await acquireInstanceLock(dir, holder)).ok).toBe(false);
    child.kill('SIGKILL');
    await new Promise<void>((resolve) => child.once('exit', () => resolve()));
    const after = await acquireInstanceLock(dir, holder);
    expect(after.ok).toBe(true);
    if (after.ok) await after.release();
  });

  it('is the same lock for every spelling of the folder (junction, case, trailing slash)', async () => {
    const root = tempDir();
    const real = path.join(root, 'data');
    mkdirSync(real);
    const junction = path.join(root, 'alias');
    symlinkSync(real, junction, 'junction');
    const first = await acquireInstanceLock(real, holder);
    expect(first.ok).toBe(true);
    for (const spelling of [junction, real.toUpperCase(), `${real}\\`]) {
      expect((await acquireInstanceLock(spelling, holder)).ok).toBe(false);
    }
    if (first.ok) await first.release();
  });
});
