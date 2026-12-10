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
  type RequestEnvelope,
  type ResponseEnvelope,
  type ServiceEvent,
} from '@tindahanpos/contracts';
import { systemClock, type Clock } from '@tindahanpos/domain';
import {
  migrate,
  MigrationError,
  openStore,
  schemaVersion,
  type Db,
} from '@tindahanpos/store-sqlite';
import type { CallContext } from './bus.ts';
import type { AppMode, AppStatus } from './commands/app-status.ts';
import type { StoreDeps } from './commands/build-store.ts';
import { createStore } from './commands/setup.ts';
import { openTrainingStore, trainingView } from './commands/training.ts';
import { acquireInstanceLock } from './instance-lock.ts';
import { Rejection } from './rejection.ts';
import {
  cleanPending,
  readMachineConfig,
  realStoreFile,
  trainingStoreFile,
} from './store-files.ts';
import { fileSystemDiskMonitor, type DiskMonitor, type DiskState } from './jobs/disk.ts';
import { Logger } from './log.ts';
import { createStoreRuntime, type StoreRuntime } from './runtime.ts';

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
/** How often idle sessions are checked; a lock comes at most this late (R-6). */
const IDLE_TICK_MS = 5_000;

interface OpenedStore {
  file: string;
  storeId: string;
  kind: 'real' | 'training';
  db: Db;
  runtime: StoreRuntime;
}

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
  let idleTimer: ReturnType<typeof setInterval> | null = null;
  const clock: Clock = { nowMs, monotonicMs: systemClock.monotonicMs };
  let mode: AppMode = 'noStore';
  let current: OpenedStore | null = null;
  let schema: number | null = null;

  const broadcast = (event: ServiceEvent) => {
    for (const port of ports.keys()) port.post({ event });
  };
  const sendTo = (webContentsId: number, event: ServiceEvent) => {
    for (const [port, ctx] of ports) if (ctx.webContentsId === webContentsId) port.post({ event });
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
    const removed = cleanPending(cfg.dataDir);
    if (removed.length > 0) log.warn('removed unfinished setup folders', { count: removed.length });
    loadActiveStore();
    pollDisk();
    timer = setInterval(pollDisk, DISK_POLL_MS);
    timer.unref();
    idleTimer = setInterval(() => {
      try {
        current?.runtime.tick();
      } catch (e) {
        log?.error('idle check failed', { errorName: (e as Error).name });
      }
    }, IDLE_TICK_MS);
    idleTimer.unref();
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

  function storeDeps(): StoreDeps {
    return { root: config?.dataDir ?? '', appVersion: config?.appVersion ?? 'unknown', clock };
  }

  function status(): AppStatus {
    return {
      mode,
      ...(current
        ? {
            store: {
              storeId: current.storeId,
              kind: current.kind,
              businessName: current.runtime.meta().businessName,
            },
          }
        : {}),
      appVersion: config?.appVersion ?? 'unknown',
      schemaVersion: schema,
      diskState: disk?.state() ?? 'ok',
    };
  }

  function setMode(next: AppMode, fields: { errorName?: string } = {}): void {
    mode = next;
    log?.info('mode', { mode, schemaVersion: schema, ...fields });
  }

  function closeCurrent(): void {
    try {
      current?.runtime.close();
    } catch (e) {
      log?.error('ending sessions failed', { errorName: (e as Error).name });
    }
    current?.db.close();
    current = null;
    schema = null;
  }

  type Attached =
    | { ok: true; store: OpenedStore; schema: number }
    | { ok: false; mode: 'recovery' | 'upgradeFailed'; errorName: string; schema: number | null };

  /**
   * Opens a store and migrates it, without touching the store that is open now (the full startup
   * sequence with integrity check and snapshot is T048). On failure the data is left untouched.
   */
  function attach(file: string, kind: 'real' | 'training'): Attached {
    if (!existsSync(file))
      return { ok: false, mode: 'recovery', errorName: 'StoreMissing', schema: null };
    let db: Db;
    try {
      db = openStore(file);
    } catch (e) {
      return { ok: false, mode: 'recovery', errorName: (e as Error).name, schema: null };
    }
    try {
      migrate(db, { appVersion: config?.appVersion ?? 'unknown' });
    } catch (e) {
      const version = safeVersion(db);
      db.close();
      const failed = e instanceof MigrationError && e.code === 'MIGRATION_FAILED';
      return {
        ok: false,
        mode: failed ? 'upgradeFailed' : 'recovery',
        errorName: (e as Error).name,
        schema: version,
      };
    }
    const meta = db.prepare('SELECT store_id, kind FROM store_meta').get() as
      { store_id: string; kind: string } | undefined;
    if (!meta || meta.kind !== kind) {
      db.close();
      return { ok: false, mode: 'recovery', errorName: 'StoreMetaMismatch', schema: null };
    }
    let runtime: StoreRuntime;
    try {
      runtime = createStoreRuntime({
        db,
        kind,
        deps: storeDeps(),
        status,
        onEvent: sendTo,
        disk: { assertWritable: () => disk?.assertWritable() },
        onInternalError: (type, opId, error) =>
          log?.error('command failed', {
            type,
            opId: opId ?? null,
            errorName: (error as Error).name,
            stack: (error as Error).stack ?? null,
          }),
        training: {
          // From Settings: switch once the command's transaction has finished.
          onTrainingOpened: (opened) => setImmediate(() => openTraining(opened.storeId)),
        },
      });
    } catch (e) {
      db.close();
      return { ok: false, mode: 'recovery', errorName: (e as Error).name, schema: null };
    }
    if (runtime.sessionsEndedAtStart > 0) {
      log?.warn('sessions ended by a restart', { count: runtime.sessionsEndedAtStart });
    }
    return {
      ok: true,
      store: { file, storeId: meta.store_id, kind, db, runtime },
      schema: schemaVersion(db),
    };
  }

  function activate(attached: Extract<Attached, { ok: true }>): void {
    closeCurrent();
    current = attached.store;
    schema = attached.schema;
    if (config) disk = fileSystemDiskMonitor(config.dataDir, attached.store.file, nowMs);
    setMode(attached.store.kind === 'real' ? 'ready' : 'training');
  }

  function openReal(file: string): void {
    const attached = attach(file, 'real');
    if (attached.ok) return activate(attached);
    closeCurrent();
    schema = attached.schema;
    setMode(attached.mode, { errorName: attached.errorName });
  }

  function loadActiveStore(): void {
    if (!config) return;
    let active: { activeStoreId: string } | null;
    try {
      active = readMachineConfig(config.dataDir);
    } catch (e) {
      closeCurrent();
      return setMode('recovery', { errorName: (e as Error).name });
    }
    if (!active) {
      closeCurrent();
      return setMode('noStore');
    }
    openReal(realStoreFile(config.dataDir, active.activeStoreId));
  }

  /** Switches to the training store. A failure keeps the current mode (training is disposable). */
  function openTraining(storeId: string): boolean {
    if (!config) return false;
    const attached = attach(trainingStoreFile(config.dataDir, storeId), 'training');
    if (!attached.ok) {
      log?.warn('training store could not be opened', { errorName: attached.errorName });
      return false;
    }
    activate(attached);
    return true;
  }

  /** Before a store is open only status queries, setup and training run. */
  function dispatchWithoutStore(request: RequestEnvelope): ResponseEnvelope {
    const opId = request.opId;
    try {
      switch (request.type) {
        case 'app.status':
          return { status: 'ok', result: status() };
        case 'op.status':
          return { status: 'ok', result: { known: false } };
        case 'session.touch':
          return { status: 'ok', result: {} };
        case 'setup.createStore':
        case 'setup.openTraining': {
          if (mode !== 'noStore' || !opId) break;
          disk?.assertWritable();
          if (request.type === 'setup.createStore') {
            const created = createStore(storeDeps(), opId, request.payload);
            loadActiveStore();
            return { opId, status: 'ok', result: created };
          }
          // Opening training again returns the same store, so a retry never makes a second one.
          const opened = openTrainingStore(storeDeps(), opId);
          if (!openTraining(opened.storeId)) {
            throw new Rejection('TRAINING_UNAVAILABLE', 'The training store could not be opened');
          }
          return { opId, status: 'ok', result: opened };
        }
      }
    } catch (e) {
      if (e instanceof Rejection)
        return { ...(opId ? { opId } : {}), status: 'rejected', error: e.toError() };
      throw e;
    }
    return reject(opId, 'NOT_ALLOWED_IN_MODE', `${request.type} is not available in ${mode} mode`);
  }

  function dispatch(raw: unknown, ctx: CallContext): ResponseEnvelope {
    const env = parseRequest(raw);
    if (!env.ok)
      return { ...(env.opId ? { opId: env.opId } : {}), status: 'rejected', error: env.error };
    if (!current) return dispatchWithoutStore(env.request);
    // A retried setup.openTraining that arrives after the switch gets the same answer again.
    if (
      current.kind === 'training' &&
      env.request.type === 'setup.openTraining' &&
      env.request.opId
    ) {
      return {
        opId: env.request.opId,
        status: 'ok',
        result: trainingView(current.db, current.storeId),
      };
    }
    if (!current.runtime.kinds().has(env.request.type)) {
      return reject(
        env.request.opId,
        'NOT_ALLOWED_IN_MODE',
        `${env.request.type} is not available in ${mode} mode yet`,
      );
    }
    return current.runtime.dispatch(raw, ctx);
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
        response = dispatch((data as { request?: unknown }).request, ctx);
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
    if (idleTimer) clearInterval(idleTimer);
    for (const port of ports.keys()) port.close();
    ports.clear();
    closeCurrent();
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
      port.onClose(() => {
        ports.delete(port);
        // The window is gone or reloaded (its token went with it): end its sessions, unless
        // another port of the same window is still open.
        if ([...ports.values()].some((c) => c.webContentsId === ctx.webContentsId)) return;
        try {
          current?.runtime.windowClosed(ctx.webContentsId);
        } catch (e) {
          log?.error('ending window sessions failed', { errorName: (e as Error).name });
        }
      });
      port.start();
      // A window that connects later still learns the current disk state.
      if (lastDiskState)
        port.post({ event: { type: 'disk.state', data: { state: lastDiskState } } });
      // AC-207: a window that was signed in before the service restarted shows the notice (a
      // window without a session ignores this).
      if (current && current.runtime.sessionsEndedAtStart > 0)
        port.post({ event: { type: 'session.ended', data: { reason: 'restart' } } });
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

function safeVersion(db: Db): number | null {
  try {
    return schemaVersion(db);
  } catch {
    return null;
  }
}

function safeUser(): string {
  try {
    return userInfo().username;
  } catch {
    return 'unknown';
  }
}
