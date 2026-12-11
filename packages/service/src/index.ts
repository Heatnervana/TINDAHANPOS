// @tindahanpos/service: the trusted core service. No Electron imports (ESLint enforces this).
export {
  createBus,
  defineCommand,
  requestHash,
  type Bus,
  type BusOptions,
  type Access,
  type Actor,
  type CallContext,
  type CommandHandler,
  type DiskGuard,
  type HandlerArgs,
} from './bus.ts';
export {
  criticalMarginBytes,
  DiskMonitor,
  fileSystemDiskMonitor,
  upgradeNeededBytes,
  type DiskProbe,
  type DiskState,
} from './jobs/disk.ts';
export { Logger, LOG_RETENTION_DAYS, type LogFields, type LogLevel } from './log.ts';
export { Rejection } from './rejection.ts';
export {
  acquireInstanceLock,
  instancePipeName,
  type InstanceHolder,
  type InstanceLockResult,
} from './instance-lock.ts';
export {
  startServiceHost,
  type FromHost,
  type HostConfig,
  type HostParent,
  type HostPort,
  type ServiceHost,
} from './host.ts';
export { hashSecret, newRecoveryCode, normalizeRecoveryCode, verifySecret } from './secrets.ts';
export {
  cleanPending,
  MachineConfigError,
  readMachineConfig,
  writeMachineConfig,
  type MachineConfig,
} from './store-files.ts';
export { buildStore, type BuildStep, type StoreDeps } from './commands/build-store.ts';
export { createStore, type CreatedStore } from './commands/setup.ts';
export {
  assertTrainingAvailable,
  openTrainingStore,
  trainingCommands,
  type OpenedTraining,
} from './commands/training.ts';
export { listActiveUsers, type AppMode, type AppStatus } from './commands/app-status.ts';
export { delayAfter, FREE_ATTEMPTS } from './auth/credentials.ts';
export { Sessions, type EndReason, type SessionInfo } from './auth/sessions.ts';
export {
  createStoreRuntime,
  type StoreMeta,
  type StoreRuntime,
  type StoreRuntimeOptions,
} from './runtime.ts';
export {
  MachineAuditLog,
  verifyMachineAudit,
  type MachineAuditCheck,
  type MachineAuditEntry,
  type MachineAuditInput,
} from './machine-audit.ts';
export {
  errorOf,
  isBusy,
  KEEP_SNAPSHOTS,
  pruneSnapshots,
  startStore,
  type ProblemReason,
  type StartError,
  type StartOptions,
  type StartOutcome,
  type StartProblem,
  type Upgrade,
  type UpgradeStep,
} from './startup.ts';
export { approvalHash, overrideCommands, useApproval } from './commands/override.ts';
export { AUDIT_PAGE_SIZE, auditCommands } from './commands/audit.ts';
export { backupCommands, backupFileName } from './commands/backup.ts';
export {
  cleanOldReceipts,
  previewPrinter,
  PrintQueue,
  removeOrphanReceipts,
  type PrinterAdapter,
  type PrintOutcome,
  type PrintRequest,
} from './jobs/print.ts';
export { escposBytes, encodeCp437, outcomeOf, windowsPrinter } from './jobs/windows-printer.ts';
