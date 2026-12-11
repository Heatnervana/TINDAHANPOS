// T058 / US4: audit history. audit.query (filter and page; a cashier may see one approved filter,
// US3), audit.export (a CSV file, audited, never overwriting) and audit.verifyChain (AC-403). There is
// no command that edits, deletes or purges entries (AC-402, FR-033); the store's triggers refuse it.
import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from 'node:fs';
import path from 'node:path';
import { COMMANDS } from '@tindahanpos/contracts';
import { exportFileName, type Clock, type Role } from '@tindahanpos/domain';
import { verifyChain, type ChainCheck, type Db } from '@tindahanpos/store-sqlite';
import { defineCommand, type HandlerArgs } from '../bus.ts';
import { authorize } from '../auth/credentials.ts';
import { Rejection } from '../rejection.ts';
import { useApproval } from './override.ts';

export const AUDIT_PAGE_SIZE = 100;

export interface AuditFilter {
  from?: string | undefined;
  to?: string | undefined;
  userId?: string | undefined;
  events?: string[] | undefined;
}

/** The state of the last chain check in this run; the owner is warned while it is broken. */
export interface AuditIntegrity {
  broken: { firstBadSeq: number } | null;
}

/** Records a failed startup check once per start (AC-403); the store stays usable. */
export function recordStartupChain(
  chain: ChainCheck | null | undefined,
  integrity: AuditIntegrity,
  append: (entry: Parameters<HandlerArgs<unknown>['audit']>[0]) => void,
): void {
  if (!chain || chain.ok) return;
  const firstBadSeq = chain.firstBadSeq ?? chain.lastSeq;
  append({
    event: 'audit.chain_failed',
    result: 'failed',
    actorUserId: null,
    target: 'audit',
    detail: { firstBadSeq, lastSeq: chain.lastSeq, when: 'startup' },
  });
  integrity.broken = { firstBadSeq };
}

interface Row {
  seq: number;
  at_utc: string;
  business_time: string;
  clock_anomaly: number;
  actor_user_id: string | null;
  actor_name: string | null;
  approver_user_id: string | null;
  approver_name: string | null;
  event: string;
  target: string | null;
  reason: string | null;
  result: string;
  detail_json: string;
  hash: string;
}

/** ISO times compare as text only in one form (2026-12-10T01:00:00.000Z). */
const canonicalTime = (iso: string) => new Date(iso).toISOString();

function select(db: Db, filter: AuditFilter, limit?: { count: number; offset: number }): Row[] {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.from) {
    where.push('a.at_utc >= ?');
    params.push(canonicalTime(filter.from));
  }
  if (filter.to) {
    where.push('a.at_utc < ?');
    params.push(canonicalTime(filter.to));
  }
  if (filter.userId) {
    where.push('(a.actor_user_id = ? OR a.approver_user_id = ?)');
    params.push(filter.userId, filter.userId);
  }
  if (filter.events && filter.events.length > 0) {
    where.push(`a.event IN (${filter.events.map(() => '?').join(', ')})`);
    params.push(...filter.events);
  }
  const sql = `SELECT a.seq, a.at_utc, a.business_time, a.clock_anomaly, a.actor_user_id,
      actor.display_name AS actor_name, a.approver_user_id, approver.display_name AS approver_name,
      a.event, a.target, a.reason, a.result, a.detail_json, a.hash
    FROM audit_entry a
    LEFT JOIN app_user actor ON actor.user_id = a.actor_user_id
    LEFT JOIN app_user approver ON approver.user_id = a.approver_user_id
    ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY a.seq
    ${limit ? 'LIMIT ? OFFSET ?' : ''}`;
  if (limit) params.push(limit.count, limit.offset);
  return db.prepare(sql).all(...params) as Row[];
}

const toEntry = (r: Row) => ({
  seq: r.seq,
  atUtc: r.at_utc,
  businessTime: r.business_time,
  clockAnomaly: r.clock_anomaly === 1,
  actorUserId: r.actor_user_id,
  actorName: r.actor_name,
  approverUserId: r.approver_user_id,
  approverName: r.approver_name,
  event: r.event,
  target: r.target,
  reason: r.reason,
  result: r.result,
  detail: JSON.parse(r.detail_json) as Record<string, unknown>,
});

const CSV_COLUMNS = [
  'seq',
  'business_time',
  'at_utc',
  'clock_anomaly',
  'actor_user_id',
  'actor_name',
  'approver_user_id',
  'approver_name',
  'event',
  'target',
  'reason',
  'result',
  'detail',
  'hash',
] as const;

/** One CSV cell. Text a spreadsheet would run as a formula gets a leading apostrophe. */
function cell(value: string | number | null): string {
  if (value === null) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csvLine(r: Row): string {
  const values: Record<(typeof CSV_COLUMNS)[number], string | number | null> = {
    seq: r.seq,
    business_time: r.business_time,
    at_utc: r.at_utc,
    clock_anomaly: r.clock_anomaly,
    actor_user_id: r.actor_user_id,
    actor_name: r.actor_name,
    approver_user_id: r.approver_user_id,
    approver_name: r.approver_name,
    event: r.event,
    target: r.target,
    reason: r.reason,
    result: r.result,
    detail: r.detail_json,
    hash: r.hash,
  };
  return CSV_COLUMNS.map((c) => cell(values[c])).join(',');
}

const BOM = String.fromCharCode(0xfeff);

const unwritable = (message: string) =>
  new Rejection('DEST_UNWRITABLE', message, { keepEffects: true });

/**
 * Writes the file next to its final name, flushes it, then gives it the final name. An existing file
 * is never replaced (the owner's data). Returns the final path.
 */
function writeExport(destination: string, lines: string[]): void {
  const dir = path.dirname(destination);
  let isDir: boolean;
  try {
    isDir = statSync(dir).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) throw unwritable('The folder does not exist or cannot be reached');
  if (existsSync(destination)) throw unwritable('A file with this name already exists there');
  const partial = `${destination}.partial`;
  let fd: number | null = null;
  try {
    fd = openSync(partial, 'wx');
    // A UTF-8 byte order mark so spreadsheet programs read Filipino names correctly.
    writeSync(fd, `${BOM}${lines.join('\r\n')}\r\n`, null, 'utf8');
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    if (existsSync(destination)) throw unwritable('A file with this name already exists there');
    renameSync(partial, destination);
  } catch (e) {
    if (fd !== null) closeSync(fd);
    rmSync(partial, { force: true });
    if (e instanceof Rejection) throw e;
    throw unwritable('The file could not be written there');
  }
}

export function auditCommands(clock: Clock, kind: 'real' | 'training', integrity: AuditIntegrity) {
  return [
    defineCommand({
      type: 'audit.query',
      kind: 'R',
      payload: COMMANDS['audit.query'].payload,
      execute: (args) => {
        const { approvalId, page, ...filter } = args.payload;
        if (approvalId === undefined) {
          authorize(args, 'audit.view', 'audit');
        } else {
          // A read has no transaction of its own: the approval's use and its audit entry commit
          // together. A refusal keeps its permission.denied entry (FR-030).
          try {
            args.db.transaction(() =>
              useApproval(args, clock, approvalId, 'audit.query', { ...filter, page }),
            )();
          } catch (e) {
            if (e instanceof Rejection && e.keepEffects) {
              args.audit({
                event: 'permission.denied',
                result: 'denied',
                actorUserId: args.ctx.actor?.userId ?? null,
                target: 'audit',
                detail: { operation: 'audit.query', why: e.code, approvalId },
              });
            }
            throw e;
          }
        }
        const rows = select(args.db, filter, {
          count: AUDIT_PAGE_SIZE + 1,
          offset: page * AUDIT_PAGE_SIZE,
        });
        const more = rows.length > AUDIT_PAGE_SIZE;
        return {
          entries: rows.slice(0, AUDIT_PAGE_SIZE).map(toEntry),
          ...(more ? { nextPage: page + 1 } : {}),
        };
      },
    }),
    defineCommand({
      type: 'audit.export',
      kind: 'W',
      payload: COMMANDS['audit.export'].payload,
      execute: (args) => {
        const actor = authorize(args, 'audit.export', 'audit');
        const { filter, destinationPath } = args.payload;
        const destination = path.join(
          path.dirname(destinationPath),
          exportFileName(kind, path.basename(destinationPath)),
        );
        const rows = select(args.db, filter);
        try {
          writeExport(destination, [CSV_COLUMNS.join(','), ...rows.map(csvLine)]);
        } catch (e) {
          if (e instanceof Rejection) {
            args.audit({
              event: 'audit.exported',
              result: 'failed',
              actorUserId: actor.userId,
              target: 'audit',
              detail: { why: e.code, filter: JSON.parse(JSON.stringify(filter)) },
            });
          }
          throw e;
        }
        args.audit({
          event: 'audit.exported',
          result: 'ok',
          actorUserId: actor.userId,
          target: 'audit',
          detail: {
            count: rows.length,
            file: path.basename(destination),
            filter: JSON.parse(JSON.stringify(filter)),
          },
        });
        return { path: destination, count: rows.length };
      },
    }),
    defineCommand({
      type: 'audit.people',
      kind: 'R',
      payload: COMMANDS['audit.people'].payload,
      // The person filter: everyone who can appear in the history, deactivated people included.
      execute: (args) => {
        authorize(args, 'audit.view', 'audit');
        const rows = args.db
          .prepare(
            'SELECT user_id, display_name, role, active FROM app_user ORDER BY active DESC, display_name',
          )
          .all() as Array<{ user_id: string; display_name: string; role: Role; active: number }>;
        return rows.map((r) => ({
          userId: r.user_id,
          displayName: r.display_name,
          role: r.role,
          active: r.active === 1,
        }));
      },
    }),
    defineCommand({
      type: 'audit.verifyChain',
      kind: 'W',
      payload: COMMANDS['audit.verifyChain'].payload,
      execute: (args) => {
        const actor = authorize(args, 'audit.view', 'audit');
        const chain = verifyChain(args.db);
        if (chain.ok) {
          args.audit({
            event: 'integrity.ok',
            result: 'ok',
            actorUserId: actor.userId,
            target: 'audit',
            detail: { lastSeq: chain.lastSeq },
          });
          args.onCommit(() => (integrity.broken = null));
          return { ok: true };
        }
        const firstBadSeq = chain.firstBadSeq ?? chain.lastSeq;
        args.audit({
          event: 'audit.chain_failed',
          result: 'failed',
          actorUserId: actor.userId,
          target: 'audit',
          detail: { firstBadSeq, lastSeq: chain.lastSeq, when: 'onDemand' },
        });
        args.onCommit(() => (integrity.broken = { firstBadSeq }));
        return { ok: false, firstBadSeq };
      },
    }),
  ];
}
