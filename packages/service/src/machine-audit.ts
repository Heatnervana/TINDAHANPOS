// machine-audit.log (task T051; research R-14): events that cannot be written into a store database
// because there is none open (recovery mode, failed upgrades, service starts before a store opens).
// Lives at <data folder>\machine-audit.log. Append-only JSON lines, one per entry, hash-chained like
// audit_entry: hash = SHA-256(prev_hash ‖ canonical JSON of the other fields). Never rotated,
// never rewritten. A line torn by a power cut stays as evidence; the next entry starts on a new line
// and chains to the last complete entry.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, writeSync } from 'node:fs';
import type { AuditEventCode, AuditResult } from '@tindahanpos/contracts';
import { canonicalJson, type Clock, type JsonValue } from '@tindahanpos/domain';

const GENESIS = '0'.repeat(64);

export interface MachineAuditInput {
  event: AuditEventCode;
  result: AuditResult;
  /** Redacted detail; never secrets. */
  detail?: { [key: string]: JsonValue };
}

export interface MachineAuditEntry {
  seq: number;
  at_utc: string;
  event: AuditEventCode;
  result: AuditResult;
  detail: { [key: string]: JsonValue };
  prev_hash: string;
  hash: string;
}

type Fields = Omit<MachineAuditEntry, 'prev_hash' | 'hash'>;

function hashOf(prev: string, f: Fields): string {
  const fields: { [key: string]: JsonValue } = {
    seq: f.seq,
    at_utc: f.at_utc,
    event: f.event,
    result: f.result,
    detail: f.detail,
  };
  return createHash('sha256')
    .update(prev + canonicalJson(fields))
    .digest('hex');
}

function parse(line: string): MachineAuditEntry | null {
  try {
    const v = JSON.parse(line) as Partial<MachineAuditEntry>;
    if (
      typeof v.seq !== 'number' ||
      typeof v.at_utc !== 'string' ||
      typeof v.event !== 'string' ||
      typeof v.result !== 'string' ||
      typeof v.prev_hash !== 'string' ||
      typeof v.hash !== 'string' ||
      typeof v.detail !== 'object' ||
      v.detail === null
    ) {
      return null;
    }
    return v as MachineAuditEntry;
  } catch {
    return null;
  }
}

export class MachineAuditLog {
  readonly #file: string;
  readonly #clock: Clock;

  constructor(file: string, clock: Clock) {
    this.#file = file;
    this.#clock = clock;
  }

  /** Appends one entry and flushes it to disk before returning. */
  append(input: MachineAuditInput): MachineAuditEntry {
    let text = '';
    if (existsSync(this.#file)) text = readFileSync(this.#file, 'utf8');
    let last: MachineAuditEntry | null = null;
    for (const line of text.split('\n')) {
      const e = line ? parse(line) : null;
      if (e) last = e;
    }
    const fields: Fields = {
      seq: (last?.seq ?? 0) + 1,
      at_utc: new Date(this.#clock.nowMs()).toISOString(),
      event: input.event,
      result: input.result,
      detail: input.detail ?? {},
    };
    const prev = last?.hash ?? GENESIS;
    const entry: MachineAuditEntry = { ...fields, prev_hash: prev, hash: hashOf(prev, fields) };
    const lead = text.length > 0 && !text.endsWith('\n') ? '\n' : '';
    const fd = openSync(this.#file, 'a');
    try {
      writeSync(fd, `${lead}${JSON.stringify(entry)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    return entry;
  }
}

export type MachineAuditCheck =
  | { ok: true; entries: number; tornLines: number[] }
  | { ok: false; entries: number; tornLines: number[]; firstBadLine: number };

/**
 * Verifies the chain. `entries` counts complete entries. `tornLines` (1-based) are lines a power cut
 * cut short: kept as evidence, and skipped, as append() does, so the chain is still checked across
 * them (review 5). Only the start of the next expected entry (`{"seq":N,...` cut off) counts as torn;
 * any other unreadable line, an inserted one included, breaks the chain. `firstBadLine` (1-based) is
 * the first line that breaks it: garbage, an edited or moved entry, or one with an entry before it
 * removed. As with any hash chain without an outside anchor, removing or cutting entries at the very
 * end cannot be told apart from a power cut there.
 */
export function verifyMachineAudit(file: string): MachineAuditCheck {
  if (!existsSync(file)) return { ok: true, entries: 0, tornLines: [] };
  const lines = readFileSync(file, 'utf8').split('\n');
  if (lines.at(-1) === '') lines.pop();
  let prev = GENESIS;
  let seq = 0;
  let entries = 0;
  const tornLines: number[] = [];
  let firstBadLine: number | null = null;
  lines.forEach((line, i) => {
    const e = parse(line);
    if (!e) {
      const head = `{"seq":${seq + 1},`;
      const torn = line.length > 0 && (head.startsWith(line) || line.startsWith(head));
      if (firstBadLine !== null) return; // past a break, nothing more is judged
      if (torn) tornLines.push(i + 1);
      else firstBadLine = i + 1;
      return;
    }
    entries++;
    if (firstBadLine !== null) return;
    const { prev_hash: p, hash, ...fields } = e;
    if (e.seq !== seq + 1 || p !== prev || hash !== hashOf(p, fields)) {
      firstBadLine = i + 1;
      return;
    }
    prev = hash;
    seq = e.seq;
  });
  return firstBadLine === null
    ? { ok: true, entries, tornLines }
    : { ok: false, entries, tornLines, firstBadLine };
}
