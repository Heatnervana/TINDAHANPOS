// JSON-lines logger (task T025; research R-13). One file per Asia/Manila day, kept 14 days.
// Only allow-listed fields with primitive values are written; anything else is dropped and its
// name listed under `redacted`, so a payload, secret or personal value can never reach the log.
import { appendFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { manilaBusinessDate } from '@tindahanpos/domain';

export const LOG_RETENTION_DAYS = 14;

const ALLOWED = new Set([
  'opId',
  'type',
  'kind',
  'ms',
  'status',
  'code',
  'event',
  'mode',
  'state',
  'seq',
  'firstBadSeq',
  'count',
  'schemaVersion',
  'fromVersion',
  'toVersion',
  'appVersion',
  'buildId',
  'pid',
  'exitCode',
  'webContentsId',
  'freeBytes',
  'dbBytes',
  'sizeBytes',
  'errorName',
  'stack',
]);

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogFields = Record<string, unknown>;

const FILE_RE = /^app-(\d{4}-\d{2}-\d{2})\.log$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export class Logger {
  private readonly dir: string;
  private readonly nowMs: () => number;

  constructor(options: { dir: string; nowMs?: () => number }) {
    this.dir = options.dir;
    this.nowMs = options.nowMs ?? Date.now;
    mkdirSync(this.dir, { recursive: true });
    this.prune();
  }

  debug(msg: string, fields: LogFields = {}): void {
    this.write('debug', msg, fields);
  }
  info(msg: string, fields: LogFields = {}): void {
    this.write('info', msg, fields);
  }
  warn(msg: string, fields: LogFields = {}): void {
    this.write('warn', msg, fields);
  }
  error(msg: string, fields: LogFields = {}): void {
    this.write('error', msg, fields);
  }

  /** Deletes app-*.log files dated 14 or more days before today (Manila). Other files are kept. */
  prune(): void {
    const cutoff = manilaBusinessDate(this.nowMs() - LOG_RETENTION_DAYS * DAY_MS);
    for (const name of readdirSync(this.dir)) {
      const date = FILE_RE.exec(name)?.[1];
      if (date && date <= cutoff) rmSync(path.join(this.dir, name), { force: true });
    }
  }

  private write(level: LogLevel, msg: string, fields: LogFields): void {
    const now = this.nowMs();
    const line: Record<string, unknown> = { t: new Date(now).toISOString(), level, msg };
    const redacted: string[] = [];
    for (const [key, value] of Object.entries(fields)) {
      const primitive = value === null || ['string', 'number', 'boolean'].includes(typeof value);
      if (ALLOWED.has(key) && primitive) line[key] = value;
      else redacted.push(key);
    }
    if (redacted.length > 0) line['redacted'] = redacted.sort();
    try {
      appendFileSync(
        path.join(this.dir, `app-${manilaBusinessDate(now)}.log`),
        `${JSON.stringify(line)}\n`,
      );
    } catch {
      // Logging must never break a command.
    }
  }
}
