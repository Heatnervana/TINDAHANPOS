// Service host (task T021; research R-1). Runs inside an Electron utilityProcess, or plain Node for
// tests and the future LAN host. Main sends `init`, then one MessagePort per renderer (`connect`);
// renderers send command envelopes straight to the service on their port. This module has no
// Electron imports: the entry file adapts Electron's parentPort and MessagePortMain to these shapes.
//
// Parent → host : { kind: 'init', config } | { kind: 'connect', webContentsId } + [port] | { kind: 'shutdown' }
// Host → parent : { kind: 'ready', pid } | { kind: 'fatal', code, holder? }
// Port → host   : { id, request }            Host → port : { id, response } | { event }
import { existsSync, mkdirSync } from 'node:fs';
import { userInfo } from 'node:os';
import path from 'node:path';
import {
  isUuidV7,
  MAX_REQUEST_BYTES,
  parseRequest,
  type CommandError,
  type ResponseEnvelope,
  type ServiceEvent,
} from '@tindahanpos/contracts';
import type { CallContext } from './bus.ts';
import { acquireInstanceLock } from './instance-lock.ts';
import { fileSystemDiskMonitor, type DiskMonitor, type DiskState } from './jobs/disk.ts';
import { Logger } from './log.ts';

export interface HostPort {
  post(message: unknown): void;
  onMessage(listener: (data: unknown) => void): void;
  onClose(listener: () => void): void;
  start(): void;
  close(): void;
}

export interface HostParent {
  post(message: FromHost): void;
  onMessage(listener: (message: unknown, ports: HostPort[]) => void): void;
}

export interface HostConfig {
  dataDir: string;
  appVersion: string;
  buildId: string;
}

export type FromHost =
  | { kind: 'ready'; pid: number }
  | { kind: 'fatal'; code: 'ALREADY_RUNNING' | 'START_FAILED'; holder?: unknown };

export interface ServiceHost {
  stop(): Promise<void>;
  /** Records an uncaught error (name and stack only) before the process exits. */
  logFatal(error: unknown): void;
}

const DISK_POLL_MS = 10_000;

export function startServiceHost(
  parent: HostParent,
  options: { nowMs?: () => number } = {},
): ServiceHost {
  const nowMs = options.nowMs ?? Date.now;
  const ports = new Map<HostPort, CallContext>();
  let config: HostConfig | null = null;
  let log: Logger | null = null;
  let disk: DiskMonitor | null = null;
  let lastDiskState: DiskState | null = null;
  let releaseLock: (() => Promise<void>) | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  const broadcast = (event: ServiceEvent) => {
    for (const port of ports.keys()) port.post({ event });
  };

  function pollDisk(): void {
    if (!disk) return;
    try {
      const state = disk.state();
      if (state !== lastDiskState) {
        lastDiskState = state;
        log?.info('disk', { state, freeBytes: disk.freeBytes() });
        broadcast({ type: 'disk.state', data: { state } });
      }
    } catch (e) {
      log?.error('disk check failed', { errorName: (e as Error).name });
    }
  }

  async function init(cfg: HostConfig): Promise<void> {
    config = cfg;
    mkdirSync(cfg.dataDir, { recursive: true });
    log = new Logger({ dir: path.join(cfg.dataDir, 'logs'), nowMs });
    const lock = await acquireInstanceLock(cfg.dataDir, {
      pid: process.pid,
      user: safeUser(),
      startedUtc: new Date(nowMs()).toISOString(),
    });
    if (!lock.ok) {
      log.warn('already running', { pid: process.pid });
      parent.post({ kind: 'fatal', code: 'ALREADY_RUNNING', holder: lock.holder });
      return;
    }
    releaseLock = lock.release;
    disk = fileSystemDiskMonitor(cfg.dataDir, null, nowMs);
    pollDisk();
    timer = setInterval(pollDisk, DISK_POLL_MS);
    timer.unref();
    log.info('service started', {
      pid: process.pid,
      appVersion: cfg.appVersion,
      buildId: cfg.buildId,
    });
    parent.post({ kind: 'ready', pid: process.pid });
  }

  function reject(
    opId: string | undefined,
    code: CommandError['code'],
    message: string,
    retryable = false,
  ): ResponseEnvelope {
    return { ...(opId ? { opId } : {}), status: 'rejected', error: { code, message, retryable } };
  }

  /** Phase 2 has no store yet (setup is T030, opening a store is T048): only pre-store queries run. */
  function dispatch(raw: unknown): ResponseEnvelope {
    const env = parseRequest(raw);
    if (!env.ok)
      return { ...(env.opId ? { opId: env.opId } : {}), status: 'rejected', error: env.error };
    const { request } = env;
    const hasStore = config !== null && existsSync(path.join(config.dataDir, 'machine.json'));
    switch (request.type) {
      case 'app.status':
        if (hasStore)
          return reject(
            undefined,
            'SERVICE_UNAVAILABLE',
            'Opening an existing store arrives with startup (T048)',
            true,
          );
        return {
          status: 'ok',
          result: {
            mode: 'noStore',
            appVersion: config?.appVersion ?? 'unknown',
            schemaVersion: null,
            diskState: disk?.state() ?? 'ok',
          },
        };
      case 'op.status':
        return { status: 'ok', result: { known: false } };
      case 'session.touch':
        return { status: 'ok', result: {} };
      default:
        return reject(request.opId, 'NOT_ALLOWED_IN_MODE', `${request.type} needs a store`);
    }
  }

  function onPortMessage(port: HostPort, ctx: CallContext, data: unknown): void {
    const id = typeof data === 'object' && data !== null && 'id' in data ? data.id : undefined;
    if (typeof id !== 'number' || !Number.isSafeInteger(id)) return; // cannot answer without an id
    const started = performance.now();
    let response: ResponseEnvelope;
    let size: number;
    try {
      size = Buffer.byteLength(JSON.stringify(data));
    } catch {
      size = Number.POSITIVE_INFINITY; // cyclic or not serializable
    }
    if (size > MAX_REQUEST_BYTES) {
      response = reject(
        undefined,
        'PAYLOAD_TOO_LARGE',
        `Requests are limited to ${MAX_REQUEST_BYTES} bytes`,
      );
    } else {
      try {
        response = dispatch((data as { request?: unknown }).request);
      } catch (e) {
        log?.error('command failed', {
          errorName: (e as Error).name,
          stack: (e as Error).stack ?? null,
        });
        response = {
          status: 'error',
          error: { code: 'INTERNAL', message: 'Unexpected service error', retryable: true },
        };
      }
    }
    const request = (data as { request?: { type?: unknown; opId?: unknown } }).request;
    log?.info('command', {
      // Only a well-formed id is logged: the field is renderer-supplied and could hold anything.
      opId: isUuidV7(request?.opId) ? request?.opId : null,
      type: typeof request?.type === 'string' ? request.type.slice(0, 64) : null,
      status: response.status,
      code: 'error' in response ? response.error.code : null,
      ms: Math.round((performance.now() - started) * 100) / 100,
      webContentsId: ctx.webContentsId,
    });
    port.post({ id, response });
  }

  async function stop(): Promise<void> {
    if (timer) clearInterval(timer);
    for (const port of ports.keys()) port.close();
    ports.clear();
    await releaseLock?.();
    releaseLock = null;
  }

  parent.onMessage((message, transferred) => {
    const msg = message as { kind?: string; config?: HostConfig; webContentsId?: number };
    if (msg.kind === 'init' && msg.config && !config) {
      init(msg.config).catch((e: unknown) => {
        log?.error('start failed', {
          errorName: (e as Error).name,
          stack: (e as Error).stack ?? null,
        });
        parent.post({ kind: 'fatal', code: 'START_FAILED' });
      });
    } else if (msg.kind === 'connect' && typeof msg.webContentsId === 'number' && transferred[0]) {
      const port = transferred[0];
      const ctx: CallContext = { webContentsId: msg.webContentsId };
      ports.set(port, ctx);
      port.onMessage((data) => onPortMessage(port, ctx, data));
      port.onClose(() => ports.delete(port));
      port.start();
      // A window that connects later still learns the current disk state.
      if (lastDiskState)
        port.post({ event: { type: 'disk.state', data: { state: lastDiskState } } });
    } else if (msg.kind === 'shutdown') {
      void stop();
    }
  });

  function logFatal(error: unknown): void {
    const e = error instanceof Error ? error : new Error(String(error));
    log?.error('fatal', { errorName: e.name, stack: e.stack ?? e.message });
  }

  return { stop, logFatal };
}

function safeUser(): string {
  try {
    return userInfo().username;
  } catch {
    return 'unknown';
  }
}
