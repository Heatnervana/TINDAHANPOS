// T021: the host protocol over real MessagePorts (Node's worker_threads ports stand in for Electron's).
import { existsSync } from 'node:fs';
import path from 'node:path';
import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { newUuidV7 } from '@tindahanpos/contracts';
import { describe, expect, it } from 'vitest';
import { startServiceHost, type FromHost, type HostParent, type HostPort } from '../src/index.ts';
import { onCleanup, tempDir } from './helpers.ts';

function nodePort(p: MessagePort): HostPort {
  return {
    post: (m) => p.postMessage(m),
    onMessage: (fn) => p.on('message', fn),
    onClose: (fn) => p.on('close', fn),
    start: () => p.start(),
    close: () => p.close(),
  };
}

async function boot(dataDir = tempDir()) {
  let deliver: ((message: unknown, ports: HostPort[]) => void) | null = null;
  const fromHost: FromHost[] = [];
  const parent: HostParent = { post: (m) => fromHost.push(m), onMessage: (fn) => (deliver = fn) };
  const host = startServiceHost(parent);
  onCleanup(() => void host.stop());
  deliver!(
    { kind: 'init', config: { dataDir, appVersion: '0.1.0', buildId: '0.1.0+dev.abc1234' } },
    [],
  );
  await expect.poll(() => fromHost.length).toBeGreaterThan(0);
  const { port1, port2 } = new MessageChannel();
  onCleanup(() => port2.close());
  deliver!({ kind: 'connect', webContentsId: 7 }, [nodePort(port1)]);
  let next = 1;
  const events: unknown[] = [];
  const waiting = new Map<number, (r: unknown) => void>();
  port2.on('message', (m: { id?: number; response?: unknown; event?: unknown }) => {
    if (m.event) events.push(m.event);
    if (m.id !== undefined) waiting.get(m.id)?.(m.response);
  });
  const send = (request: unknown) =>
    new Promise<Record<string, unknown>>((resolve) => {
      const id = next++;
      waiting.set(id, resolve as (r: unknown) => void);
      port2.postMessage({ id, request });
    });
  return { fromHost, send, events, dataDir, host };
}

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
