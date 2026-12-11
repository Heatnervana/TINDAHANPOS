// Store runtime: everything the service runs for one open store (real or training). It owns the bus,
// the sessions and the idle timer check, and resolves the request's session token into the
// CallContext before the bus sees it. The host (host.ts) keeps one runtime per open store; tests drive
// a runtime directly with a fake clock.
import type { ResponseEnvelope, ServiceEvent } from '@tindahanpos/contracts';
import { AuditWriter, schemaVersion, type ChainCheck, type Db } from '@tindahanpos/store-sqlite';
import {
  createBus,
  type Bus,
  type CallContext,
  type CommandHandler,
  type DiskGuard,
} from './bus.ts';
import { authCommands } from './auth/commands.ts';
import { Sessions } from './auth/sessions.ts';
import { listUsersCommand, statusCommand, type AppStatus } from './commands/app-status.ts';
import { auditCommands, recordStartupChain, type AuditIntegrity } from './commands/audit.ts';
import { backupCommands } from './commands/backup.ts';
import type { StoreDeps } from './commands/build-store.ts';
import { overrideCommands } from './commands/override.ts';
import { settingsCommands } from './commands/settings.ts';
import { setupWhenReady } from './commands/setup.ts';
import { trainingCommands, type TrainingCommandDeps } from './commands/training.ts';
import { recoveryCommands } from './commands/recovery.ts';
import { diagCommands } from './commands/diag.ts';
import type { DiagEnv } from './diag.ts';
import { userCommands } from './commands/users.ts';

export interface StoreRuntimeOptions {
  db: Db;
  kind: 'real' | 'training';
  deps: StoreDeps;
  /** Sends a service event to one window. */
  onEvent?: (webContentsId: number, event: ServiceEvent) => void;
  /** The host's app.status; tests get a status built from the store. */
  status?: () => AppStatus;
  disk?: DiskGuard;
  onInternalError?: (type: string, opId: string | undefined, error: unknown) => void;
  training?: Pick<TrainingCommandDeps, 'onTrainingOpened' | 'onTrainingRemoved'>;
  /** The audit chain check from startup (AC-403): a failure is recorded and the owner warned. */
  startupChain?: ChainCheck | null;
  /** Versions and the data folder for diagnostics (US8); tests get them from `deps`. */
  diagnostics?: () => Omit<DiagEnv, 'status'>;
}

export interface StoreMeta {
  storeId: string;
  kind: 'real' | 'training';
  businessName: string;
}

export interface StoreRuntime {
  dispatch(raw: unknown, ctx: { webContentsId: number }): ResponseEnvelope;
  kinds(): ReadonlyMap<string, string>;
  /** Locks sessions whose idle period has run out (the host calls this every few seconds). */
  tick(): void;
  meta(): StoreMeta;
  /** Sessions a previous run left open; the host tells windows that connect (AC-207). */
  readonly sessionsEndedAtStart: number;
  /** The window's port closed: its sessions end (they cannot be used again). */
  windowClosed(webContentsId: number): void;
  /** Graceful stop: ends the sessions. The caller closes the database. */
  close(): void;
  /** Set while the audit chain is known to be broken in this run (AC-403). */
  auditIntegrity(): { firstBadSeq: number } | null;
}

const sessionToken = (raw: unknown): string | undefined => {
  const session = (raw as { session?: unknown } | null)?.session;
  return typeof session === 'string' ? session : undefined;
};

const requestType = (raw: unknown): string | undefined => {
  const type = (raw as { type?: unknown } | null)?.type;
  return typeof type === 'string' ? type : undefined;
};

export function createStoreRuntime(options: StoreRuntimeOptions): StoreRuntime {
  const { db, kind, deps } = options;
  const audit = new AuditWriter(db, deps.clock);
  const integrity: AuditIntegrity = { broken: null };
  recordStartupChain(options.startupChain, integrity, (entry) => audit.append(entry));
  const sessions = new Sessions(db, deps.clock, audit, options.onEvent ?? (() => {}), (what, e) =>
    options.onInternalError?.(what, undefined, e),
  );

  const meta = (): StoreMeta => {
    const row = db.prepare('SELECT store_id, business_name FROM store_meta').get() as {
      store_id: string;
      business_name: string;
    };
    return { storeId: row.store_id, kind, businessName: row.business_name };
  };
  const status =
    options.status ??
    ((): AppStatus => ({
      mode: kind === 'real' ? 'ready' : 'training',
      store: meta(),
      appVersion: deps.appVersion,
      schemaVersion: schemaVersion(db),
      diskState: 'ok',
      ...(integrity.broken ? { auditIntegrity: integrity.broken } : {}),
    }));

  const handlers: CommandHandler[] = [
    statusCommand(status),
    listUsersCommand,
    ...authCommands(sessions, deps.clock),
    ...recoveryCommands(sessions, deps.clock),
    ...userCommands(sessions, deps.clock),
    ...settingsCommands(deps.clock),
    ...overrideCommands(deps.clock),
    ...auditCommands(deps.clock, kind, integrity),
    ...diagCommands(
      () => ({
        appVersion: deps.appVersion,
        buildId: 'unknown',
        dataDir: deps.root,
        ...options.diagnostics?.(),
        status,
      }),
      deps.clock,
      kind,
    ),
    ...backupCommands(deps.clock, kind, {
      freeBytesAt: deps.freeBytesAt,
      onStep: deps.onBackupStep,
    }),
  ] as CommandHandler[];
  if (kind === 'real') {
    handlers.push(
      setupWhenReady as unknown as CommandHandler,
      ...(trainingCommands({
        ...deps,
        ...options.training,
        // Opening training from Settings ends this window's real-store session (a switch).
        endSession: (args) => sessions.endWindow(args, 'switch'),
      }) as CommandHandler[]),
    );
  }

  const bus: Bus = createBus({
    db,
    audit,
    handlers,
    ...(options.disk ? { disk: options.disk } : {}),
    ...(options.onInternalError ? { onInternalError: options.onInternalError } : {}),
  });

  return {
    dispatch(raw, ctx) {
      const token = sessionToken(raw);
      const resolved = sessions.resolve(token, ctx.webContentsId);
      const type = requestType(raw);
      // Write commands are user activity; reads are not (a window could poll).
      if (token && resolved.actor && type && bus.kinds().get(type) === 'W') sessions.touch(token);
      const full: CallContext = { webContentsId: ctx.webContentsId, ...resolved };
      return bus.dispatch(raw, full);
    },
    kinds: () => bus.kinds(),
    tick: () => sessions.tick(),
    meta,
    sessionsEndedAtStart: sessions.endedAtStart,
    windowClosed: (webContentsId) => sessions.windowClosed(webContentsId),
    close: () => sessions.closeAll(),
    auditIntegrity: () => integrity.broken,
  };
}
