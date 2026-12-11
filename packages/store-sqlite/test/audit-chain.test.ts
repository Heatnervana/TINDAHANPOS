// T014: canonical hashing, genesis, edit detection at the right seq, clock anomaly (R-7, R-11).
import { createHash } from 'node:crypto';
import path from 'node:path';
import { canonicalJson, type Clock } from '@tindahanpos/domain';
import { describe, expect, it } from 'vitest';
import { AuditWriter, GENESIS_HASH, migrate, openStore, verifyChain } from '../src/index.ts';
import { entryHash, rowJson } from '../src/audit.ts';
import { tempDir } from './helpers.ts';

class FakeClock implements Clock {
  wall = Date.parse('2026-12-10T01:00:00.000Z');
  mono = 1_000_000;
  nowMs(): number {
    return this.wall;
  }
  monotonicMs(): number {
    return this.mono;
  }
  advance(ms: number): void {
    this.wall += ms;
    this.mono += ms;
  }
}

function setup() {
  const db = openStore(path.join(tempDir(), 'store.db'));
  migrate(db, { appVersion: 't' });
  const clock = new FakeClock();
  return { db, clock, writer: new AuditWriter(db, clock) };
}

describe('audit hash chain', () => {
  it('starts from the genesis hash and links each entry to the previous one', () => {
    const { db, writer, clock } = setup();
    const a = writer.append({ event: 'store.created', result: 'ok', actorUserId: null });
    clock.advance(1000);
    const b = writer.append({
      event: 'auth.signin',
      result: 'ok',
      actorUserId: 'u1',
      detail: { method: 'password' },
    });
    expect(GENESIS_HASH).toBe('0'.repeat(64));
    expect(a.seq).toBe(1);
    expect(a.prev_hash).toBe(GENESIS_HASH);
    expect(b.seq).toBe(2);
    expect(b.prev_hash).toBe(a.hash);
    expect(b.business_time).toBe('2026-12-10T09:00:01.000+08:00');
    db.close();
  });

  it('hashes SHA-256(prev_hash ‖ canonical JSON of the other fields)', () => {
    const { db, writer } = setup();
    const e = writer.append({
      event: 'settings.changed',
      result: 'ok',
      actorUserId: 'u1',
      target: 'setting:idle',
      detail: { before: { m: 5 }, after: { m: 10 } },
    });
    const { hash, prev_hash, ...fields } = e;
    expect(hash).toBe(
      createHash('sha256')
        .update(prev_hash + canonicalJson(fields))
        .digest('hex'),
    );
    expect(e.detail_json).toBe('{"after":{"m":10},"before":{"m":5}}');
    db.close();
  });

  it('verifies an intact chain, including incrementally from a seq', () => {
    const { db, writer } = setup();
    for (let i = 0; i < 20; i++)
      writer.append({ event: 'auth.signin', result: 'ok', actorUserId: `u${i}` });
    expect(verifyChain(db)).toEqual({ ok: true, lastSeq: 20 });
    expect(verifyChain(db, { fromSeq: 15 })).toEqual({ ok: true, lastSeq: 20 });
    db.close();
  });

  it('detects an edit made outside the app at the edited seq (AC-403)', () => {
    const { db, writer } = setup();
    for (let i = 0; i < 10; i++)
      writer.append({ event: 'auth.signin', result: 'ok', actorUserId: `u${i}` });
    // Simulate tampering by someone holding the file: bypass the triggers.
    db.exec('drop trigger audit_entry_no_update');
    db.exec("update audit_entry set actor_user_id = 'intruder' where seq = 7");
    expect(verifyChain(db)).toEqual({ ok: false, lastSeq: 10, firstBadSeq: 7 });
    db.close();
  });

  it('keeps verifying text with a lone surrogate, which SQLite stores as U+FFFD (T071 review)', () => {
    const { db, writer } = setup();
    writer.append({
      event: 'override.approved',
      result: 'ok',
      actorUserId: 'u1',
      target: 'settings \ud800',
      reason: 'busy store \udfff today',
      detail: { note: 'half \ud83d pair' },
    });
    writer.append({ event: 'auth.signin', result: 'ok', actorUserId: 'u2' });
    expect(verifyChain(db)).toEqual({ ok: true, lastSeq: 2 });
    const row = db.prepare('SELECT target, reason FROM audit_entry WHERE seq = 1').get();
    expect(row).toEqual({ target: 'settings \ufffd', reason: 'busy store \ufffd today' });
    db.close();
  });

  it('detects a deleted entry as a sequence gap', () => {
    const { db, writer } = setup();
    for (let i = 0; i < 5; i++)
      writer.append({ event: 'auth.signin', result: 'ok', actorUserId: `u${i}` });
    db.exec('drop trigger audit_entry_no_delete');
    db.exec('delete from audit_entry where seq = 3');
    expect(verifyChain(db)).toMatchObject({ ok: false, firstBadSeq: 3 });
    db.close();
  });

  it('detects entries cut from the end, and a head moved back with them (review 6/7)', () => {
    const { db, writer } = setup();
    for (let i = 0; i < 5; i++)
      writer.append({ event: 'auth.signin', result: 'ok', actorUserId: `u${i}` });
    expect(verifyChain(db)).toMatchObject({ ok: true, lastSeq: 5 });
    db.exec('drop trigger audit_entry_no_delete');
    db.exec('delete from audit_entry where seq >= 4');
    expect(verifyChain(db)).toMatchObject({ ok: false, lastSeq: 3, firstBadSeq: 4 });
    // The head refuses to move back, and cannot be removed, while its triggers stand.
    expect(() => db.exec('update audit_head set seq = 3')).toThrow(/forward/);
    expect(() => db.exec('delete from audit_head')).toThrow(/forward/);
    db.close();
  });

  it('detects the whole history removed', () => {
    const { db, writer } = setup();
    writer.append({ event: 'auth.signin', result: 'ok', actorUserId: 'u1' });
    db.exec('drop trigger audit_entry_no_delete');
    db.exec('delete from audit_entry');
    expect(verifyChain(db)).toMatchObject({ ok: false, lastSeq: 0, firstBadSeq: 1 });
    db.close();
  });

  it('detects the last entry replaced by a re-hashed one', () => {
    const { db, writer } = setup();
    for (let i = 0; i < 3; i++)
      writer.append({ event: 'auth.signin', result: 'ok', actorUserId: `u${i}` });
    db.exec('drop trigger audit_entry_no_delete');
    db.exec('drop trigger audit_head_follow');
    db.exec('delete from audit_entry where seq = 3');
    writer.append({ event: 'auth.signin', result: 'ok', actorUserId: 'someone else' });
    expect(verifyChain(db)).toMatchObject({ ok: false, firstBadSeq: 3 });
    db.close();
  });

  it('continues the chain across writer instances (restart)', () => {
    const { db, writer, clock } = setup();
    writer.append({ event: 'store.created', result: 'ok', actorUserId: null });
    clock.advance(5000);
    const next = new AuditWriter(db, clock).append({
      event: 'service.restarted',
      result: 'ok',
      actorUserId: null,
    });
    expect(next.seq).toBe(2);
    expect(verifyChain(db).ok).toBe(true);
    db.close();
  });
});

describe('clock anomaly (research R-11)', () => {
  it('flags a wall-clock jump that the monotonic clock did not see, and records clock.anomaly', () => {
    const { db, writer, clock } = setup();
    writer.append({ event: 'auth.signin', result: 'ok', actorUserId: 'u1' });
    clock.wall -= 60 * 60_000; // clock set back one hour
    clock.mono += 1000;
    const e = writer.append({ event: 'auth.signout', result: 'ok', actorUserId: 'u1' });
    expect(e.clock_anomaly).toBe(1);
    const events = db.prepare('select event, clock_anomaly from audit_entry order by seq').all();
    expect(events).toEqual([
      { event: 'auth.signin', clock_anomaly: 0 },
      { event: 'auth.signout', clock_anomaly: 1 },
      { event: 'clock.anomaly', clock_anomaly: 1 },
    ]);
    expect(verifyChain(db).ok).toBe(true);
    db.close();
  });

  it('does not flag idle gaps', () => {
    const { db, writer, clock } = setup();
    writer.append({ event: 'auth.signin', result: 'ok', actorUserId: 'u1' });
    clock.advance(3 * 60 * 60_000);
    expect(
      writer.append({ event: 'session.locked', result: 'ok', actorUserId: 'u1' }).clock_anomaly,
    ).toBe(0);
    db.close();
  });

  it('flags a start-up clock earlier than the last stored entry', () => {
    const { db, writer, clock } = setup();
    writer.append({ event: 'auth.signin', result: 'ok', actorUserId: 'u1' });
    const restarted = new FakeClock();
    restarted.wall = clock.wall - 24 * 60 * 60_000;
    const e = new AuditWriter(db, restarted).append({
      event: 'service.restarted',
      result: 'ok',
      actorUserId: null,
    });
    expect(e.clock_anomaly).toBe(1);
    db.close();
  });
});

describe('chain stability across schema changes (review fix)', () => {
  it('still verifies after a later migration adds a column to audit_entry', () => {
    const { db, writer } = setup();
    for (let i = 0; i < 3; i++)
      writer.append({ event: 'auth.signin', result: 'ok', actorUserId: `u${i}` });
    db.exec('ALTER TABLE audit_entry ADD COLUMN register_id TEXT');
    expect(verifyChain(db)).toEqual({ ok: true, lastSeq: 3 });
    writer.append({ event: 'auth.signout', result: 'ok', actorUserId: 'u0' });
    expect(verifyChain(db)).toEqual({ ok: true, lastSeq: 4 });
    db.close();
  });
});

// S1/T071: the start-up chain check uses a fixed-shape encoder for speed. It must give the same
// bytes as canonicalJson for every row, or old entries would stop verifying.
describe('fast row encoding (T071)', () => {
  const base = {
    seq: 1,
    entry_id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
    at_utc: '2026-12-10T01:00:00.000Z',
    business_time: '2026-12-10T09:00:00.000+08:00',
    clock_anomaly: 0 as const,
    actor_user_id: null,
    approver_user_id: null,
    event: 'auth.signin' as const,
    target: null,
    reason: null,
    result: 'ok' as const,
    op_id: null,
    detail_json: '{}',
  };
  const odd = [
    'Aling Nena\'s "store"',
    'back\\slash / slash',
    'tab\tnew\nline\u0000\u001f',
    'ñ é 中文 😀 \u2028 \u2029',
    '\ud800 lone surrogate',
    '',
    '{"before":{"idleLockMinutes":5},"after":{"idleLockMinutes":7}}',
  ];

  it('gives the same text as canonicalJson for every column and value shape', () => {
    const rows = [
      base,
      { ...base, seq: 9_007_199_254_740_991, clock_anomaly: 1 as const },
      ...odd.map((text, i) => ({
        ...base,
        seq: i + 2,
        actor_user_id: text,
        approver_user_id: text,
        target: text,
        reason: text,
        op_id: text,
        detail_json: text,
      })),
    ];
    for (const row of rows) expect(rowJson(row)).toBe(canonicalJson(row));
  });

  it('falls back to canonicalJson for a shape it does not know', () => {
    const extra = { ...base, extra_column: 'x' } as unknown as typeof base;
    expect(rowJson(extra)).toBe(canonicalJson(extra));
    const bool = { ...base, clock_anomaly: true } as unknown as typeof base;
    expect(rowJson(bool)).toBe(canonicalJson(bool));
    class Row {
      constructor() {
        Object.assign(this, base);
      }
    }
    const instance = new Row() as unknown as typeof base;
    expect(() => rowJson(instance)).toThrow(TypeError);
    const nan = { ...base, seq: Number.NaN };
    expect(() => rowJson(nan)).toThrow(TypeError);
  });

  it('keeps entryHash = SHA-256(prev_hash ‖ canonical JSON)', () => {
    for (const text of odd) {
      const row = { ...base, reason: text };
      expect(entryHash(GENESIS_HASH, row)).toBe(
        createHash('sha256')
          .update(GENESIS_HASH + canonicalJson(row))
          .digest('hex'),
      );
    }
  });
});
