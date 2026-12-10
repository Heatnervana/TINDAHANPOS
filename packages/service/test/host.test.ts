// T021: the host protocol over real MessagePorts (Node's worker_threads ports stand in for Electron's).
import { existsSync } from 'node:fs';
import path from 'node:path';
import { newUuidV7 } from '@tindahanpos/contracts';
import { describe, expect, it } from 'vitest';
import type { FromHost } from '../src/index.ts';
import { boot } from './host-harness.ts';

describe('service host', () => {
  it('starts, takes the instance lock and reports ready', async () => {
    const { fromHost, dataDir } = await boot();
    expect(fromHost).toEqual([{ kind: 'ready', pid: process.pid }]);
    expect(existsSync(path.join(dataDir, 'instance.lock'))).toBe(true);
    expect(existsSync(path.join(dataDir, 'logs'))).toBe(true);
  });

  it('answers app.status with noStore before any store exists', async () => {
    const { send, events } = await boot();
    expect(await send({ type: 'app.status', v: 1, payload: {} })).toEqual({
      status: 'ok',
      result: {
        mode: 'noStore',
        appVersion: '0.1.0',
        schemaVersion: null,
        diskState: expect.any(String),
      },
    });
    expect(events).toContainEqual({ type: 'disk.state', data: { state: expect.any(String) } });
  });

  it('refuses unknown commands, oversize requests and store commands without a store', async () => {
    const { send } = await boot();
    expect(await send({ type: 'audit.delete', v: 1, payload: {} })).toMatchObject({
      error: { code: 'UNKNOWN_COMMAND' },
    });
    expect(
      await send({ type: 'app.status', v: 1, payload: { pad: 'x'.repeat(70_000) } }),
    ).toMatchObject({
      error: { code: 'PAYLOAD_TOO_LARGE' },
    });
    const opId = newUuidV7();
    expect(await send({ opId, type: 'auth.lock', v: 1, payload: {} })).toMatchObject({
      opId,
      status: 'rejected',
      error: { code: 'NOT_ALLOWED_IN_MODE' },
    });
  });

  it('a second service on the same data folder reports ALREADY_RUNNING (AC-605)', async () => {
    const { dataDir } = await boot();
    const second = await boot(dataDir).catch((e: unknown) => e);
    expect(second).toBeInstanceOf(Object);
    expect((second as { fromHost: FromHost[] }).fromHost).toEqual([
      {
        kind: 'fatal',
        code: 'ALREADY_RUNNING',
        holder: expect.objectContaining({ pid: process.pid }),
      },
    ]);
  });

  it('writes one log line per command with the opId and no payload values', async () => {
    const { send, dataDir } = await boot();
    const opId = newUuidV7();
    await send({
      opId,
      type: 'auth.signIn',
      v: 1,
      payload: { userId: newUuidV7(), secret: 'secret-pin-0000' },
    });
    const { readdirSync, readFileSync } = await import('node:fs');
    const logDir = path.join(dataDir, 'logs');
    const text = readdirSync(logDir)
      .map((f) => readFileSync(path.join(logDir, f), 'utf8'))
      .join('');
    expect(text).toContain(`"opId":"${opId}"`);
    expect(text).not.toContain('secret-pin-0000');
  });

  it('does not log an opId that is not a UUIDv7 (it could hold anything)', async () => {
    const { send, dataDir } = await boot();
    await send({ opId: 'pin-4321-leaked', type: 'auth.lock', v: 1, payload: {} });
    const { readdirSync, readFileSync } = await import('node:fs');
    const logDir = path.join(dataDir, 'logs');
    const text = readdirSync(logDir)
      .map((f) => readFileSync(path.join(logDir, f), 'utf8'))
      .join('');
    expect(text).toContain('"type":"auth.lock"');
    expect(text).not.toContain('pin-4321-leaked');
  });

  it('logs a fatal error with its stack before the process exits', async () => {
    const { host, dataDir } = await boot();
    host.logFatal(new TypeError('boom at startup'));
    const { readdirSync, readFileSync } = await import('node:fs');
    const logDir = path.join(dataDir, 'logs');
    const text = readdirSync(logDir)
      .map((f) => readFileSync(path.join(logDir, f), 'utf8'))
      .join('');
    expect(text).toMatch(/"level":"error","msg":"fatal".*"errorName":"TypeError".*boom at startup/);
  });
});
