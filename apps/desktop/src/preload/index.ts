// Sandboxed preload (task T023). Exposes a frozen `window.pos` with:
//   invoke(request) : only command types in the published allow-list (packages/contracts), size-capped
//   on(type, fn)    : only the published service events
//   pickFolder()    : the Windows folder picker (main process); resolves to the chosen path or null
// Commands travel on a MessagePort that main brokers to the core service (research R-1). If the
// service restarts, requests in flight resolve as retryable SERVICE_UNAVAILABLE; the caller retries
// with the same opId (or asks op.status), so nothing is lost or duplicated.
import { COMMAND_KINDS, MAX_REQUEST_BYTES } from '@tindahanpos/contracts/command-types';
import { SERVICE_EVENTS } from '@tindahanpos/contracts/events';
import type {
  CommandError,
  RequestEnvelope,
  ResponseEnvelope,
  ServiceEventType,
} from '@tindahanpos/contracts';
import { contextBridge, ipcRenderer } from 'electron';
import type { PosBridge } from './api.d.ts';

const REQUEST_TIMEOUT_MS = 30_000;

interface WebPort {
  postMessage(message: unknown): void;
  start(): void;
  close(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

interface Pending {
  resolve: (response: ResponseEnvelope) => void;
  message: { id: number; request: RequestEnvelope };
  timer: ReturnType<typeof setTimeout>;
}

let port: WebPort | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();
const queued: number[] = [];
const listeners = new Map<ServiceEventType, Set<(data: Record<string, unknown>) => void>>();

function failure(
  code: CommandError['code'],
  message: string,
  opId: unknown,
  retryable: boolean,
): ResponseEnvelope {
  const status = code === 'SERVICE_UNAVAILABLE' ? 'error' : 'rejected';
  return {
    ...(typeof opId === 'string' ? { opId } : {}),
    status,
    error: { code, message, retryable },
  };
}

function settle(id: number, response: ResponseEnvelope): void {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  clearTimeout(p.timer);
  p.resolve(response);
}

function onPortMessage(data: unknown): void {
  if (typeof data !== 'object' || data === null) return;
  const msg = data as {
    id?: unknown;
    response?: ResponseEnvelope;
    event?: { type?: unknown; data?: unknown };
  };
  if (typeof msg.id === 'number' && msg.response) {
    settle(msg.id, msg.response);
  } else if (msg.event && typeof msg.event.type === 'string') {
    const set = listeners.get(msg.event.type as ServiceEventType);
    for (const fn of set ?? []) {
      try {
        fn((msg.event.data ?? {}) as Record<string, unknown>);
      } catch {
        // A failing listener must not break the others.
      }
    }
  }
}

ipcRenderer.on('pos:port', (event) => {
  const next = event.ports[0] as unknown as WebPort | undefined;
  if (!next) return;
  port?.close();
  port = next;
  port.onmessage = (e) => onPortMessage(e.data);
  port.start();
  for (const id of queued.splice(0)) {
    const p = pending.get(id);
    if (p) port.postMessage(p.message);
  }
});

ipcRenderer.on('pos:service-down', () => {
  port?.close();
  port = null;
  queued.length = 0;
  for (const [id, p] of [...pending]) {
    settle(
      id,
      failure(
        'SERVICE_UNAVAILABLE',
        'The store service is restarting. Try again.',
        p.message.request.opId,
        true,
      ),
    );
  }
});

function invoke(request: RequestEnvelope): Promise<ResponseEnvelope> {
  const opId = (request as { opId?: unknown } | null)?.opId;
  const type = (request as { type?: unknown } | null)?.type;
  if (typeof type !== 'string' || !Object.hasOwn(COMMAND_KINDS, type)) {
    return Promise.resolve(failure('UNKNOWN_COMMAND', 'Unknown command', opId, false));
  }
  let size: number;
  try {
    size = new TextEncoder().encode(JSON.stringify({ id: 0, request })).length;
  } catch {
    return Promise.resolve(failure('VALIDATION', 'Request is not serializable', opId, false));
  }
  if (size > MAX_REQUEST_BYTES) {
    return Promise.resolve(
      failure(
        'PAYLOAD_TOO_LARGE',
        `Requests are limited to ${MAX_REQUEST_BYTES} bytes`,
        opId,
        false,
      ),
    );
  }
  return new Promise((resolve) => {
    const id = nextId++;
    const message = { id, request };
    const timer = setTimeout(
      () =>
        settle(
          id,
          failure('SERVICE_UNAVAILABLE', 'The store service did not answer in time.', opId, true),
        ),
      REQUEST_TIMEOUT_MS,
    );
    pending.set(id, { resolve, message, timer });
    if (port) port.postMessage(message);
    else queued.push(id);
  });
}

function on(type: ServiceEventType, listener: (data: Record<string, unknown>) => void): () => void {
  if (!(SERVICE_EVENTS as readonly string[]).includes(type) || typeof listener !== 'function') {
    throw new TypeError('Unknown service event');
  }
  const set = listeners.get(type) ?? new Set();
  listeners.set(type, set);
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}

const bridge: PosBridge = Object.freeze({
  build: Object.freeze({
    buildId: __TINDAHANPOS_BUILD__.buildId,
    version: __TINDAHANPOS_BUILD__.version,
  }),
  invoke,
  on,
  pickFolder: async (): Promise<string | null> => {
    const picked: unknown = await ipcRenderer.invoke('pos:pickFolder');
    return typeof picked === 'string' ? picked : null;
  },
});

contextBridge.exposeInMainWorld('pos', bridge);
ipcRenderer.send('pos:connect');
