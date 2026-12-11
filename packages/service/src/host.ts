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
  COMMANDS,
  describeIssues,
  isUuidV7,
  MAX_REQUEST_BYTES,
  parseRequest,
  type CommandError,
  type RequestEnvelope,
  type ResponseEnvelope,
  type ServiceEvent,
} from '@tindahanpos/contracts';
import { systemClock, type Clock, type JsonValue } from '@tindahanpos/domain';
import {
  migrate,
  openStore,
  schemaVersion,
  type ChainCheck,
  type Db,
} from '@tindahanpos/store-sqlite';
import { requestHash, type CallContext } from './bus.ts';
import type { AppMode, AppStatus } from './commands/app-status.ts';
import type { StoreDeps } from './commands/build-store.ts';
import { bundleRejection } from './commands/diag.ts';
import { createStore } from './commands/setup.ts';
import {
  buildBundle,
  bundleFileName,
  BundleWriteError,
  diagSummary,
  writeBundle,
  type DiagEnv,
} from './diag.ts';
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
import { MachineAuditLog } from './machine-audit.ts';
import {
  errorOf,
  startStore,
  storeReasonFor,
  type StartError,
  type StartProblem,
} from './startup.ts';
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
  options: {
    nowMs?: () => number;
    /** Free bytes on the data drive; tests stub it (T047). Default: the real drive. */
    freeBytes?: () => number;
    /** Tests only: awaited before the store opens at start, to hold the host in `starting`. */
    beforeOpen?: () => Promise<void>;
  } = {},
): ServiceHost {
  const nowMs = options.nowMs ?? Date.now;
  const monitor = (dataDir: string, dbFile: string | null) =>
    fileSystemDiskMonitor(dataDir, dbFile, nowMs, options.freeBytes);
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
  /** The real store's audit chain state, kept while the training store is open (review 6/7). */
  let realIntegrity: { firstBadSeq: number } | null = null;
  /** When the start checks last passed on the real store (diagnostics, FR-050). */
  let startupCheckedUtc: string | null = null;
  let schema: number | null = null;
  let problem: StartProblem | null = null;
  let machineAudit: MachineAuditLog | null = null;
  /** While a store is being opened (an upgrade may take a while), requests wait for it. */
  let opening: Promise<void> | null = null;
  let stopped = false;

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
    if (stopped) {
      // stop() ran while the lock was being taken: give it back and start nothing.
      await lock.release();
      return;
    }
    releaseLock = lock.release;
    machineAudit = new MachineAuditLog(path.join(cfg.dataDir, 'machine-audit.log'), clock);
    recordMachine('service.restarted', 'ok', {
      appVersion: cfg.appVersion,
      buildId: cfg.buildId,
    });
    disk = monitor(cfg.dataDir, null);
    const removed = cleanPending(cfg.dataDir);
    if (removed.length > 0) log.warn('removed unfinished setup folders', { count: removed.length });
    // Windows connect now, before the store opens: an upgrade can take minutes, and while it runs
    // app.status answers `starting` and every other request waits for the store (review 3).
    mode = 'starting';
    parent.post({ kind: 'ready', pid: process.pid });
    await loadActiveStore(true);
    if (stopped) return;
    // AC-207 for windows that connected while the store was opening.
    if (current && current.runtime.sessionsEndedAtStart > 0)
      broadcast({ type: 'session.ended', data: { reason: 'restart' } });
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
      mode,
    });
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
      ...(problem ? { problem } : {}),
      ...(integrityNow() ? { auditIntegrity: integrityNow()! } : {}),
    };
  }

  function setMode(next: AppMode, error?: StartError): void {
    mode = next;
    log?.info('mode', {
      mode,
      schemaVersion: schema,
      reason: problem?.reason ?? null,
      ...(error
        ? {
            errorName: error.name,
            errorCode: error.code ?? null,
            causeName: error.cause?.name ?? null,
            causeCode: error.cause?.code ?? null,
          }
        : {}),
    });
  }

  /** machine-audit.log (R-14). A failure to write it is logged, never fatal. */
  function recordMachine(
    event:
      | 'service.restarted'
      | 'recovery_mode.entered'
      | 'schema.upgrade_failed'
      | 'integrity.failed'
      | 'diag.bundle_exported',
    result: 'ok' | 'failed',
    detail: { [key: string]: JsonValue },
  ): void {
    try {
      machineAudit?.append({ event, result, detail });
    } catch (e) {
      log?.error('machine audit write failed', { event, errorName: (e as Error).name });
    }
  }

  /** Recovery, refused or upgradeFailed: no store is open; the reason is kept for app.status. */
  function enterProblem(
    next: 'recovery' | 'refused' | 'upgradeFailed',
    version: number | null,
    found: StartProblem,
    error?: StartError,
  ): void {
    closeCurrent();
    schema = version;
    problem = found;
    setMode(next, error);
    const detail: { [key: string]: JsonValue } = { mode: next };
    for (const [k, v] of Object.entries(found)) {
      if (k !== 'storeFile' && v !== undefined) detail[k] = v as JsonValue;
    }
    // What failed (review 10): the error's name and code, never its message or a path.
    if (error) {
      detail['errorName'] = error.name;
      if (error.code !== undefined) detail['errorCode'] = error.code;
      if (error.cause) {
        detail['causeName'] = error.cause.name;
        if (error.cause.code !== undefined) detail['causeCode'] = error.cause.code;
      }
    }
    // FR-030 "integrity-check results": a damaged store is named as such before the mode change.
    if (found.reason === 'integrity') recordMachine('integrity.failed', 'failed', detail);
    recordMachine(
      next === 'upgradeFailed' ? 'schema.upgrade_failed' : 'recovery_mode.entered',
      'failed',
      detail,
    );
  }

  function closeCurrent(): void {
    // The training store has no say on the real store's history: keep its last known state.
    if (current?.kind === 'real') realIntegrity = current.runtime.auditIntegrity() ?? null;
    try {
      current?.runtime.close();
    } catch (e) {
      log?.error('ending sessions failed', { errorName: (e as Error).name });
    }
    current?.db.close();
    current = null;
    schema = null;
    problem = null;
  }

  type Attached =
    { ok: true; store: OpenedStore; schema: number } | { ok: false; error: StartError };

  /** Builds the runtime over an open, current store. Closes `db` on failure. */
  function bind(
    db: Db,
    file: string,
    kind: 'real' | 'training',
    startupChain?: ChainCheck | null,
  ): Attached {
    let meta: { store_id: string; kind: string } | undefined;
    try {
      meta = db.prepare('SELECT store_id, kind FROM store_meta').get() as typeof meta;
    } catch (e) {
      db.close();
      return { ok: false, error: errorOf(e) };
    }
    if (!meta || meta.kind !== kind) {
      db.close();
      return { ok: false, error: { name: 'StoreMetaMismatch' } };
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
        ...(startupChain !== undefined ? { startupChain } : {}),
        onInternalError: (type, opId, error) =>
          log?.error('command failed', {
            type,
            opId: opId ?? null,
            errorName: (error as Error).name,
            stack: (error as Error).stack ?? null,
          }),
        diagnostics: () => diagEnvBase(),
        training: {
          // From Settings: switch once the command's transaction has finished.
          onTrainingOpened: (opened) => setImmediate(() => openTraining(opened.storeId)),
        },
      });
    } catch (e) {
      db.close();
      return { ok: false, error: errorOf(e) };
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

  /** Training stores are disposable: migrated in place, without a snapshot. */
  function attachTraining(file: string): Attached {
    if (!existsSync(file)) return { ok: false, error: { name: 'StoreMissing' } };
    let db: Db;
    try {
      db = openStore(file);
    } catch (e) {
      return { ok: false, error: errorOf(e) };
    }
    try {
      migrate(db, { appVersion: config?.appVersion ?? 'unknown' });
    } catch (e) {
      db.close();
      return { ok: false, error: errorOf(e) };
    }
    return bind(db, file, 'training');
  }

  /** The real store's chain state; while training it is the state the real store was left in. */
  function integrityNow(): { firstBadSeq: number } | null {
    if (current?.kind === 'real') return current.runtime.auditIntegrity() ?? null;
    return current ? realIntegrity : null;
  }

  function activate(attached: Extract<Attached, { ok: true }>): void {
    closeCurrent();
    // Opening the real store checks its chain again (startup check) and decides afresh.
    if (attached.store.kind === 'real') realIntegrity = null;
    current = attached.store;
    schema = attached.schema;
    if (config) disk = monitor(config.dataDir, attached.store.file);
    setMode(attached.store.kind === 'real' ? 'ready' : 'training');
  }

  /** The startup sequence (T048). Without a pending upgrade it finishes without waiting. */
  async function openReal(file: string, storeId: string): Promise<void> {
    const outcome = await startStore(file, {
      kind: 'real',
      appVersion: config?.appVersion ?? 'unknown',
      clock,
      freeBytes: () => disk?.freeBytes() ?? 0,
      expectedStoreId: storeId,
    });
    if (stopped) {
      if (outcome.kind === 'ready') outcome.db.close();
      return;
    }
    if (outcome.kind !== 'ready') {
      return enterProblem(outcome.kind, outcome.schemaVersion, outcome.problem, outcome.error);
    }
    if (outcome.upgraded) {
      log?.info('schema upgraded', {
        fromVersion: outcome.upgraded.fromVersion,
        toVersion: outcome.upgraded.toVersion,
      });
    }
    // quick_check passed to get here; with the audit chain too, it is the last data check (FR-050).
    if (!outcome.chain || outcome.chain.ok)
      startupCheckedUtc = new Date(clock.nowMs()).toISOString();
    if (outcome.chain && !outcome.chain.ok) {
      // AC-403: the runtime records audit.chain_failed and app.status warns the owner.
      log?.warn('audit chain check failed', { firstBadSeq: outcome.chain.firstBadSeq ?? null });
    }
    const attached = bind(outcome.db, file, 'real', outcome.chain);
    if (attached.ok) return activate(attached);
    const up = outcome.upgraded;
    if (up) {
      // The upgrade committed: the screen must not say nothing changed, and names the copy (review 7).
      return enterProblem(
        'recovery',
        outcome.schemaVersion,
        {
          reason: 'startFailed',
          storeFile: file,
          fromVersion: up.fromVersion,
          toVersion: up.toVersion,
          ...(up.snapshotPath ? { snapshotPath: up.snapshotPath } : {}),
        },
        attached.error,
      );
    }
    enterProblem(
      'recovery',
      outcome.schemaVersion,
      { reason: bindFailureReason(attached.error), storeFile: file },
      attached.error,
    );
  }

  function loadActiveStore(atStart = false): Promise<void> {
    const run = async () => {
      if (atStart && options.beforeOpen) await options.beforeOpen();
      if (!config || stopped) return;
      let active: { activeStoreId: string } | null;
      try {
        active = readMachineConfig(config.dataDir);
      } catch {
        return enterProblem('recovery', null, { reason: 'configUnreadable' });
      }
      if (!active) {
        closeCurrent();
        return setMode('noStore');
      }
      await openReal(realStoreFile(config.dataDir, active.activeStoreId), active.activeStoreId);
    };
    const done = run()
      .catch((e: unknown) => {
        log?.error('store open failed', {
          errorName: (e as Error).name,
          stack: (e as Error).stack ?? null,
        });
        // An app fault (for example a bad migration list), not a problem with the store (review 16).
        if (!stopped) enterProblem('recovery', null, { reason: 'startFailed' }, errorOf(e));
      })
      .finally(() => {
        if (opening === done) opening = null;
      });
    opening = done;
    return done;
  }

  /** Switches to the training store. A failure keeps the current mode (training is disposable). */
  function openTraining(storeId: string): boolean {
    if (!config) return false;
    const attached = attachTraining(trainingStoreFile(config.dataDir, storeId));
    if (!attached.ok) {
      log?.warn('training store could not be opened', { errorName: attached.error.name });
      return false;
    }
    activate(attached);
    return true;
  }

  /** Versions and the data folder for diagnostics (FR-050, FR-052). */
  function diagEnvBase(): Omit<DiagEnv, 'status'> {
    return {
      appVersion: config?.appVersion ?? 'unknown',
      buildId: config?.buildId ?? 'unknown',
      dataDir: config?.dataDir ?? '',
      lastStartupCheckUtc: () => startupCheckedUtc,
      ...(disk ? { freeBytes: () => disk?.freeBytes() ?? 0 } : {}),
    };
  }

  /**
   * Support bundles exported with no store open: there is no operation_result table, so a retry
   * with the same opId gets its first answer from here and writes no second file (review F6).
   */
  const bundlesWithoutStore = new Map<string, { hash: string; response: ResponseEnvelope }>();

  /** Before a store is open only status queries, setup and training run. */
  function dispatchWithoutStore(request: RequestEnvelope): ResponseEnvelope {
    const opId = request.opId;
    try {
      switch (request.type) {
        case 'app.status':
          return { status: 'ok', result: status() };
        // AC-802: diagnostics need no store and no sign-in (anyone at the PC); the store file is
        // never opened. The export is recorded in machine-audit.log.
        case 'diag.summary':
          return { status: 'ok', result: diagSummary({ ...diagEnvBase(), status }, null) };
        case 'diag.exportBundle': {
          if (!opId || !config) break;
          const parsed = COMMANDS['diag.exportBundle'].payload.safeParse(request.payload);
          if (!parsed.success) throw new Rejection('VALIDATION', describeIssues(parsed.error));
          const hash = requestHash(request.type, parsed.data);
          const earlier = bundlesWithoutStore.get(opId);
          if (earlier) {
            if (earlier.hash === hash) return earlier.response;
            throw new Rejection(
              'OP_ID_CONFLICT',
              'This opId was already used for a different request',
            );
          }
          const nowMs = clock.nowMs();
          const name = bundleFileName(null, nowMs);
          let file: string;
          try {
            const text = buildBundle({ ...diagEnvBase(), status }, null, nowMs);
            file = writeBundle(parsed.data.destinationDir, name, text);
          } catch (e) {
            recordMachine('diag.bundle_exported', 'failed', {
              mode,
              why: e instanceof BundleWriteError ? e.message : 'write failed',
            });
            throw bundleRejection(e);
          }
          recordMachine('diag.bundle_exported', 'ok', { mode, file: name });
          const response: ResponseEnvelope = { opId, status: 'ok', result: { path: file } };
          bundlesWithoutStore.set(opId, { hash, response });
          return response;
        }
        // A problem mode answers only app.status (contract; review 17).
        case 'op.status':
          if (mode !== 'noStore') break;
          return { status: 'ok', result: { known: false } };
        case 'session.touch':
          if (mode !== 'noStore') break;
          return { status: 'ok', result: {} };
        case 'setup.createStore':
        case 'setup.openTraining': {
          if (mode !== 'noStore' || !opId) break;
          disk?.assertWritable();
          if (request.type === 'setup.createStore') {
            const created = createStore(storeDeps(), opId, request.payload);
            // A new store is current: it opens without a snapshot, before the next request.
            void loadActiveStore();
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
    // While the store opens at start, app.status answers `starting` at once; the rest waits.
    if (opening && !(mode === 'starting' && isStatusQuery(data))) {
      // In order: every message queued on the same promise runs after it, first come first served.
      void opening.then(() => onPortMessage(port, ctx, data));
      return;
    }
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
    stopped = true;
    if (timer) clearInterval(timer);
    if (idleTimer) clearInterval(idleTimer);
    for (const port of ports.keys()) port.close();
    ports.clear();
    // An open in progress finishes first (it closes what it opened), then the lock goes (review 15).
    if (opening) await opening;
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

function isStatusQuery(data: unknown): boolean {
  const request = (data as { request?: { type?: unknown } } | null)?.request;
  return request?.type === 'app.status';
}

/**
 * A runtime that could not start over an opened store (no upgrade ran): why, for the owner. A disk
 * or file fault is named as such; only an error that says nothing about either is an app fault.
 */
function bindFailureReason(error: StartError): StartProblem['reason'] {
  if (error.name === 'StoreMetaMismatch') return 'storeMismatch';
  return storeReasonFor(error) ?? storeReasonFor(error.cause) ?? 'startFailed';
}

function safeUser(): string {
  try {
    return userInfo().username;
  } catch {
    return 'unknown';
  }
}
