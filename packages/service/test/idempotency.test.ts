// T013: idempotent writes through the command bus (architecture §4, data-model.md operation_result).
import path from 'node:path';
import { newUuidV7 } from '@tindahanpos/contracts';
import { systemClock } from '@tindahanpos/domain';
import { AuditWriter, migrate, openStore } from '@tindahanpos/store-sqlite';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createBus, defineCommand, Rejection, requestHash, type DiskGuard } from '../src/index.ts';
import { onCleanup, tempDir } from './helpers.ts';

let failNext = false;

const increment = defineCommand({
  type: 'test.increment',
  kind: 'W',
  access: 'public',
  payload: z.strictObject({ by: z.number().int().min(1).max(10) }),
  execute({ db, payload, audit }) {
    if (failNext) {
      failNext = false;
      throw new Error('simulated crash before commit');
    }
    db.prepare('update test_counter set value = value + ? where id = 1').run(payload.by);
    const { value } = db.prepare('select value from test_counter where id = 1').get() as {
      value: number;
    };
    if (value > 25) throw new Rejection('VALIDATION', 'Counter would exceed 25');
    audit({
      event: 'settings.changed',
      result: 'ok',
      target: 'test:counter',
      detail: { after: value },
    });
    return { value };
  },
});

const secretIssue = defineCommand({
  type: 'test.issueSecret',
  kind: 'W',
  access: 'public',
  payload: z.strictObject({}),
  execute: () => ({ recoveryCode: 'ABCD-EFGH-IJKL' }),
  redact: () => ({ replayed: true, recoveryCodeShown: true }),
});

function setup(disk?: DiskGuard) {
  const db = openStore(path.join(tempDir(), 'store.db'));
  onCleanup(() => db.close());
  migrate(db, { appVersion: 't' });
  db.exec(
    'create table test_counter(id integer primary key, value integer not null); insert into test_counter values (1, 0);',
  );
  const audit = new AuditWriter(db, systemClock);
  const bus = createBus({
    db,
    audit,
    handlers: [increment, secretIssue],
    ...(disk ? { disk } : {}),
  });
  const counter = () =>
    (db.prepare('select value from test_counter').get() as { value: number }).value;
  const send = (opId: string | undefined, type: string, payload: unknown) =>
    bus.dispatch({ ...(opId ? { opId } : {}), type, v: 1, payload }, { webContentsId: 1 });
  return { db, bus, counter, send };
}

describe('idempotent write commands', () => {
  it('a replay with the same opId returns the stored result and does not repeat the effect', () => {
    const { send, counter, db } = setup();
    const opId = newUuidV7();
    const first = send(opId, 'test.increment', { by: 2 });
    const second = send(opId, 'test.increment', { by: 2 });
    expect(first).toEqual({ opId, status: 'ok', result: { value: 2 } });
    expect(second).toEqual(first);
    expect(counter()).toBe(2);
    expect(
      db.prepare("select count(*) as n from audit_entry where event = 'settings.changed'").get(),
    ).toEqual({ n: 1 });
  });

  it('the same opId with a different payload is refused with OP_ID_CONFLICT', () => {
    const { send, counter } = setup();
    const opId = newUuidV7();
    send(opId, 'test.increment', { by: 2 });
    const conflict = send(opId, 'test.increment', { by: 3 });
    expect(conflict).toMatchObject({
      opId,
      status: 'rejected',
      error: { code: 'OP_ID_CONFLICT', retryable: false },
    });
    expect(counter()).toBe(2);
  });

  it('stores validation rejections so a retry gets the same answer', () => {
    const { send, db } = setup();
    const opId = newUuidV7();
    const r1 = send(opId, 'test.increment', { by: 99 });
    const r2 = send(opId, 'test.increment', { by: 99 });
    expect(r1).toMatchObject({ status: 'rejected', error: { code: 'VALIDATION' } });
    expect(r2).toEqual(r1);
    expect(db.prepare('select status from operation_result where op_id = ?').get(opId)).toEqual({
      status: 'rejected',
    });
  });

  it('rolls back the effects of a handler rejection but keeps the rejection', () => {
    const { send, counter } = setup();
    for (let i = 0; i < 2; i++) send(newUuidV7(), 'test.increment', { by: 10 });
    const opId = newUuidV7();
    expect(send(opId, 'test.increment', { by: 10 })).toMatchObject({
      status: 'rejected',
      error: { code: 'VALIDATION' },
    });
    expect(counter()).toBe(20);
    expect(send(opId, 'test.increment', { by: 10 })).toMatchObject({
      status: 'rejected',
      error: { code: 'VALIDATION' },
    });
  });

  it('an unexpected failure commits nothing, so the same opId can be retried', () => {
    const { send, counter, db } = setup();
    const opId = newUuidV7();
    failNext = true;
    expect(send(opId, 'test.increment', { by: 1 })).toMatchObject({
      status: 'error',
      error: { code: 'INTERNAL', retryable: true },
    });
    expect(db.prepare('select count(*) as n from operation_result').get()).toEqual({ n: 0 });
    expect(send(opId, 'test.increment', { by: 1 })).toMatchObject({
      status: 'ok',
      result: { value: 1 },
    });
    expect(counter()).toBe(1);
  });

  it('never stores secrets: the replay gets the redacted result', () => {
    const { send, db } = setup();
    const opId = newUuidV7();
    expect(send(opId, 'test.issueSecret', {})).toMatchObject({
      status: 'ok',
      result: { recoveryCode: 'ABCD-EFGH-IJKL' },
    });
    expect(send(opId, 'test.issueSecret', {})).toMatchObject({
      status: 'ok',
      result: { replayed: true, recoveryCodeShown: true },
    });
    const stored = db
      .prepare('select result_json from operation_result where op_id = ?')
      .get(opId) as { result_json: string };
    expect(stored.result_json).not.toContain('ABCD');
  });

  it('refuses writes before BEGIN when the disk is critical, without storing anything', () => {
    let state: 'ok' | 'critical' = 'critical';
    const { send, counter, db } = setup({
      assertWritable: () => {
        if (state === 'critical')
          throw new Rejection('DISK_CRITICAL', 'Disk almost full', { retryable: true });
      },
    });
    const opId = newUuidV7();
    expect(send(opId, 'test.increment', { by: 1 })).toMatchObject({
      status: 'rejected',
      error: { code: 'DISK_CRITICAL', retryable: true },
    });
    expect(db.prepare('select count(*) as n from operation_result').get()).toEqual({ n: 0 });
    state = 'ok';
    expect(send(opId, 'test.increment', { by: 1 })).toMatchObject({ status: 'ok' });
    expect(counter()).toBe(1);
  });

  it('refuses payload values that have no canonical form as VALIDATION, without storing them', () => {
    const { send, db } = setup();
    for (const bad of [{ by: undefined }, { by: new Date(0) }, { by: Number.NaN }]) {
      expect(send(newUuidV7(), 'test.increment', bad)).toMatchObject({
        status: 'rejected',
        error: { code: 'VALIDATION', retryable: false },
      });
    }
    expect(db.prepare('select count(*) as n from operation_result').get()).toEqual({ n: 0 });
  });

  it('refuses malformed envelopes and unknown commands', () => {
    const { bus, send } = setup();
    expect(
      bus.dispatch({ type: 'test.increment', v: 1, payload: { by: 1 } }, { webContentsId: 1 }),
    ).toMatchObject({
      status: 'rejected',
      error: { code: 'VALIDATION' },
    });
    expect(send(newUuidV7(), 'audit.delete', {})).toMatchObject({
      status: 'rejected',
      error: { code: 'UNKNOWN_COMMAND' },
    });
  });
});

describe('op.status (architecture §6)', () => {
  it('needs a session and answers only the sender of the command', () => {
    const { send, bus } = setup();
    const opId = newUuidV7();
    const done = send(opId, 'test.increment', { by: 4 });
    // Sent without a session, so the command has no recorded sender: op.status needs a session
    // and answers only the sender (sessions.review.test.ts covers a signed-in sender).
    expect(send(undefined, 'op.status', { opId })).toMatchObject({
      status: 'rejected',
      error: { code: 'NOT_SIGNED_IN' },
    });
    expect(
      bus.dispatch(
        { type: 'op.status', v: 1, payload: { opId } },
        {
          webContentsId: 1,
          session: { token: 't', userId: 'someone', role: 'owner', locked: false },
        },
      ),
    ).toEqual({ status: 'ok', result: { known: false } });
    expect(done).toMatchObject({ status: 'ok' });
  });
});

describe('live response equals its replay (review fix)', () => {
  const noResult = defineCommand({
    type: 'test.noResult',
    kind: 'W',
    access: 'public',
    payload: z.strictObject({}),
    execute: () => undefined,
  });
  const richResult = defineCommand({
    type: 'test.richResult',
    kind: 'W',
    access: 'public',
    payload: z.strictObject({}),
    execute: () => ({ at: new Date(0), gone: undefined, n: 1 }),
  });

  it('returns exactly what a retry with the same opId returns', () => {
    const db = openStore(path.join(tempDir(), 'store.db'));
    onCleanup(() => db.close());
    migrate(db, { appVersion: 't' });
    const bus = createBus({
      db,
      audit: new AuditWriter(db, systemClock),
      handlers: [noResult, richResult],
    });
    for (const type of ['test.noResult', 'test.richResult']) {
      const opId = newUuidV7();
      const first = bus.dispatch({ opId, type, v: 1, payload: {} }, { webContentsId: 1 });
      const replay = bus.dispatch({ opId, type, v: 1, payload: {} }, { webContentsId: 1 });
      expect(first).toStrictEqual(replay);
    }
  });
});

describe('request_hash never contains a secret (review of setup, research R-5)', () => {
  it('masks secret fields before hashing, but still tells different requests apart', () => {
    const user = '01900000-0000-7000-8000-000000000001';
    expect(requestHash('auth.signIn', { userId: user, secret: '1111' })).toBe(
      requestHash('auth.signIn', { userId: user, secret: '2222' }),
    );
    expect(
      requestHash('setup.createStore', { owner: { username: 'a', password: 'p1-secret' } }),
    ).toBe(requestHash('setup.createStore', { owner: { username: 'a', password: 'p2-secret' } }));
    expect(requestHash('auth.signIn', { userId: user, secret: '1' })).not.toBe(
      requestHash('auth.signIn', { userId: '01900000-0000-7000-8000-000000000002', secret: '1' }),
    );
  });
});
