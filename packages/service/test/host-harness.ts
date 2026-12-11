// Boots the service host over real MessagePorts (Node's worker_threads ports stand in for Electron's).
import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { expect } from 'vitest';
import { startServiceHost, type FromHost, type HostParent, type HostPort } from '../src/index.ts';
import { onCleanup, tempDir } from './helpers.ts';

export type Sent = Record<string, unknown> & {
  status?: string;
  result?: Record<string, unknown>;
  error?: { code: string };
};

export function nodePort(p: MessagePort): HostPort {
  return {
    post: (m) => p.postMessage(m),
    onMessage: (fn) => p.on('message', fn),
    onClose: (fn) => p.on('close', fn),
    start: () => p.start(),
    close: () => p.close(),
  };
}

export async function boot(
  dataDir = tempDir(),
  options: {
    freeBytes?: () => number;
    nowMs?: () => number;
    beforeOpen?: () => Promise<void>;
    /** Default true: return once the store has been opened (app.status no longer `starting`). */
    waitForOpen?: boolean;
  } = {},
) {
  const { waitForOpen = true, ...hostOptions } = options;
  let deliver: ((message: unknown, ports: HostPort[]) => void) | null = null;
  const fromHost: FromHost[] = [];
  const parent: HostParent = { post: (m) => fromHost.push(m), onMessage: (fn) => (deliver = fn) };
  const host = startServiceHost(parent, hostOptions);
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
    new Promise<Sent>((resolve) => {
      const id = next++;
      waiting.set(id, resolve as (r: unknown) => void);
      port2.postMessage({ id, request });
    });
  if (waitForOpen) {
    // An upgrade (snapshot, verify, migrate) can take seconds when the whole suite runs at once.
    await expect
      .poll(async () => (await send({ type: 'app.status', v: 1, payload: {} })).result?.['mode'], {
        timeout: 20_000,
      })
      .not.toBe('starting');
  }
  return { fromHost, send, events, dataDir, host };
}
