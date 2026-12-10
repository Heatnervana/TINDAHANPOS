// @tindahanpos/service: the trusted core service. No Electron imports (ESLint enforces this).
export {
  createBus,
  defineCommand,
  requestHash,
  type Bus,
  type BusOptions,
  type CallContext,
  type CommandHandler,
  type DiskGuard,
  type HandlerArgs,
} from './bus.ts';
export { DiskMonitor, fileSystemDiskMonitor, type DiskProbe, type DiskState } from './jobs/disk.ts';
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
