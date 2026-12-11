// Audit writer and chain verification (task T019; research R-7, R-11; FR-030–FR-032).
// hash = SHA-256(prev_hash ‖ canonical JSON of every other column); genesis prev_hash = 64 zeros.
import { hash } from 'node:crypto';
import { newUuidV7, type AuditEventCode, type AuditResult } from '@tindahanpos/contracts';
import { canonicalJson, manilaBusinessTime, type Clock, type JsonValue } from '@tindahanpos/domain';
import type { Db } from './connection.ts';

export const GENESIS_HASH = '0'.repeat(64);

/**
 * The columns covered by the hash, fixed for all time. A later migration may add columns to
 * audit_entry; they are not part of the hash, so old entries keep verifying.
 */
export const AUDIT_HASHED_COLUMNS = [
  'seq',
  'entry_id',
  'at_utc',
  'business_time',
  'clock_anomaly',
  'actor_user_id',
  'approver_user_id',
  'event',
  'target',
  'reason',
  'result',
  'op_id',
  'detail_json',
] as const;
/** A wall-clock change larger than this, not seen by the monotonic clock, is an anomaly. */
export const CLOCK_ANOMALY_MS = 5 * 60 * 1000;

export interface AuditInput {
  event: AuditEventCode;
  result: AuditResult;
  actorUserId?: string | null;
  approverUserId?: string | null;
  target?: string | null;
  reason?: string | null;
  opId?: string | null;
  /** Redacted detail; never secrets. For setting and user changes use { before, after } (FR-032). */
  detail?: { [key: string]: JsonValue };
}

export interface AuditRow {
  seq: number;
  entry_id: string;
  at_utc: string;
  business_time: string;
  clock_anomaly: 0 | 1;
  actor_user_id: string | null;
  approver_user_id: string | null;
  event: AuditEventCode;
  target: string | null;
  reason: string | null;
  result: AuditResult;
  op_id: string | null;
  detail_json: string;
  prev_hash: string;
  hash: string;
}

type Fields = Omit<AuditRow, 'prev_hash' | 'hash'>;
// Compile-time check: the hashed column list and the row fields are the same set.
true satisfies [Exclude<keyof Fields, (typeof AUDIT_HASHED_COLUMNS)[number]>] extends [never]
  ? [Exclude<(typeof AUDIT_HASHED_COLUMNS)[number], keyof Fields>] extends [never]
    ? true
    : false
  : false;

const SORTED_COLUMNS = [...AUDIT_HASHED_COLUMNS].sort();
const KEY_PREFIXES = SORTED_COLUMNS.map((k) => `${JSON.stringify(k)}:`);

/**
 * canonicalJson of one audit row, without the generic encoder's per-key work (T071: the start-up
 * check of 250,000 entries took 2.8 s, now about 1.6 s). Same bytes for every row: the keys are the
 * hashed columns in canonicalJson's sort order and every value is null, a string or a finite number.
 * Anything else, including an extra key, goes to canonicalJson itself.
 */
export function rowJson(fields: Fields): string {
  const row = fields as unknown as Record<string, unknown>;
  const proto = Object.getPrototypeOf(row) as unknown;
  if (
    (proto !== Object.prototype && proto !== null) ||
    Object.keys(row).length !== SORTED_COLUMNS.length
  )
    return canonicalJson(fields);
  return encodeColumns(row) ?? canonicalJson(fields);
}

/** The hashed columns of `row` in canonical form; null when a value is not null, string or number. */
function encodeColumns(row: Record<string, unknown>): string | null {
  let out = '{';
  for (let i = 0; i < SORTED_COLUMNS.length; i++) {
    const value = row[SORTED_COLUMNS[i]!];
    let text: string;
    if (value === null) text = 'null';
    else if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)))
      text = JSON.stringify(value);
    else return null;
    out += (i === 0 ? '' : ',') + KEY_PREFIXES[i]! + text;
  }
  return `${out}}`;
}

export function entryHash(prevHash: string, fields: Fields): string {
  return hash('sha256', prevHash + rowJson(fields));
}

/**
 * SQLite stores a lone UTF-16 surrogate as U+FFFD, so text hashed as given would never verify once
 * read back (T071 review). The text is made well-formed first, as it will be stored. detail_json is
 * safe already: JSON escapes lone surrogates.
 */
function wellFormed(text: string | null | undefined): string | null {
  return text === null || text === undefined ? null : text.toWellFormed();
}

const INSERT = `INSERT INTO audit_entry
  (seq, entry_id, at_utc, business_time, clock_anomaly, actor_user_id, approver_user_id, event, target, reason, result, op_id, detail_json, prev_hash, hash)
  VALUES (@seq, @entry_id, @at_utc, @business_time, @clock_anomaly, @actor_user_id, @approver_user_id, @event, @target, @reason, @result, @op_id, @detail_json, @prev_hash, @hash)`;

export class AuditWriter {
  private readonly db: Db;
  private readonly clock: Clock;
  /** Wall and monotonic time of the previous entry written by this writer (this service run). */
  private last: { wall: number; mono: number } | null = null;

  constructor(db: Db, clock: Clock) {
    this.db = db;
    this.clock = clock;
  }

  /** Appends an entry inside the caller's transaction (or its own). Returns the stored row. */
  append(input: AuditInput): AuditRow {
    return this.db.transaction(() => {
      const wall = this.clock.nowMs();
      const mono = this.clock.monotonicMs();
      const anomaly = this.detectAnomaly(wall, mono);
      this.last = { wall, mono };
      const row = this.insert(input, wall, anomaly ? 1 : 0);
      if (anomaly) {
        this.insert(
          { event: 'clock.anomaly', result: 'ok', actorUserId: null, detail: anomaly },
          wall,
          1,
        );
      }
      return row;
    })();
  }

  private detectAnomaly(wall: number, mono: number): { [key: string]: JsonValue } | null {
    if (this.last) {
      const wallDeltaMs = wall - this.last.wall;
      const monotonicDeltaMs = Math.round(mono - this.last.mono);
      return Math.abs(wallDeltaMs - monotonicDeltaMs) > CLOCK_ANOMALY_MS
        ? { kind: 'jump', wallDeltaMs, monotonicDeltaMs }
        : null;
    }
    const previous = this.db
      .prepare('SELECT at_utc FROM audit_entry ORDER BY seq DESC LIMIT 1')
      .get() as { at_utc: string } | undefined;
    if (previous && wall < Date.parse(previous.at_utc)) {
      return {
        kind: 'behind_last_entry',
        lastAtUtc: previous.at_utc,
        nowUtc: new Date(wall).toISOString(),
      };
    }
    return null;
  }

  private insert(input: AuditInput, wall: number, clockAnomaly: 0 | 1): AuditRow {
    const head = this.db
      .prepare('SELECT seq, hash FROM audit_entry ORDER BY seq DESC LIMIT 1')
      .get() as { seq: number; hash: string } | undefined;
    const fields: Fields = {
      seq: (head?.seq ?? 0) + 1,
      entry_id: newUuidV7(wall),
      at_utc: new Date(wall).toISOString(),
      business_time: manilaBusinessTime(wall),
      clock_anomaly: clockAnomaly,
      actor_user_id: wellFormed(input.actorUserId),
      approver_user_id: wellFormed(input.approverUserId),
      event: input.event,
      target: wellFormed(input.target),
      reason: wellFormed(input.reason),
      result: input.result,
      op_id: wellFormed(input.opId),
      detail_json: canonicalJson(input.detail ?? {}),
    };
    const prevHash = head?.hash ?? GENESIS_HASH;
    const row: AuditRow = { ...fields, prev_hash: prevHash, hash: entryHash(prevHash, fields) };
    this.db.prepare(INSERT).run(row);
    return row;
  }
}

export interface ChainCheck {
  ok: boolean;
  lastSeq: number;
  firstBadSeq?: number;
}

/** Recomputes the chain. With `fromSeq`, trusts entries before it (incremental startup check). */
export function verifyChain(db: Db, options: { fromSeq?: number } = {}): ChainCheck {
  const lastSeq = (
    db.prepare('SELECT ifnull(max(seq), 0) AS n FROM audit_entry').get() as { n: number }
  ).n;
  const from = Math.max(1, options.fromSeq ?? 1);
  let prevHash = GENESIS_HASH;
  if (from > 1) {
    const before = db.prepare('SELECT hash FROM audit_entry WHERE seq = ?').get(from - 1) as
      { hash: string } | undefined;
    if (!before) return { ok: false, lastSeq, firstBadSeq: from - 1 };
    prevHash = before.hash;
  }
  let expected = from;
  for (const raw of db
    .prepare(
      `SELECT ${AUDIT_HASHED_COLUMNS.join(', ')}, prev_hash, hash FROM audit_entry WHERE seq >= ? ORDER BY seq`,
    )
    .iterate(from)) {
    // The SELECT gives exactly the hashed columns plus prev_hash and hash, so the row is encoded
    // as it is, without copying it (T071). The table is STRICT, so no other value type occurs.
    const row = raw as AuditRow;
    const text = encodeColumns(row as unknown as Record<string, unknown>);
    if (
      row.seq !== expected ||
      row.prev_hash !== prevHash ||
      text === null ||
      row.hash !== hash('sha256', row.prev_hash + text)
    ) {
      return { ok: false, lastSeq, firstBadSeq: expected };
    }
    prevHash = row.hash;
    expected++;
  }
  // Entries cut from the end leave a valid chain: the last one must be the recorded head (0003).
  const hasHead = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'audit_head'")
    .get();
  if (hasHead) {
    const head = db.prepare('SELECT seq, hash FROM audit_head WHERE id = 1').get() as
      { seq: number; hash: string } | undefined;
    if (!head) {
      if (lastSeq > 0) return { ok: false, lastSeq, firstBadSeq: lastSeq };
    } else if (head.seq > lastSeq) {
      return { ok: false, lastSeq, firstBadSeq: lastSeq + 1 };
    } else if (head.seq < lastSeq) {
      return { ok: false, lastSeq, firstBadSeq: head.seq + 1 };
    } else if (head.hash !== prevHash && lastSeq >= from) {
      return { ok: false, lastSeq, firstBadSeq: lastSeq };
    } else if (lastSeq < from) {
      const last = db.prepare('SELECT hash FROM audit_entry WHERE seq = ?').get(lastSeq) as
        { hash: string } | undefined;
      if (lastSeq > 0 && last?.hash !== head.hash) {
        return { ok: false, lastSeq, firstBadSeq: lastSeq };
      }
    }
  }
  return { ok: true, lastSeq };
}
