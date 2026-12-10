// T012: durability pragmas (research R-2), append-only audit, operation_result uniqueness.
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { migrate, openStore } from '../src/index.ts';
import { tempDir } from './helpers.ts';

function freshStore() {
  const db = openStore(path.join(tempDir(), 'store.db'));
  migrate(db, { appVersion: '0.1.0+test' });
  return db;
}

const auditRow = {
  seq: 1,
  entry_id: '01900000-0000-7000-8000-000000000001',
  at_utc: '2026-12-10T00:00:00.000Z',
  business_time: '2026-12-10T08:00:00.000+08:00',
  clock_anomaly: 0,
  event: 'store.created',
  result: 'ok',
  detail_json: '{}',
  prev_hash: '0'.repeat(64),
  hash: 'f'.repeat(64),
};

describe('connection pragmas (data-model.md, research R-2)', () => {
  it('opens with WAL, synchronous=FULL, foreign_keys=ON and a busy timeout', () => {
    const db = freshStore();
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(db.pragma('synchronous', { simple: true })).toBe(2);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(db.pragma('busy_timeout', { simple: true })).toBe(5000);
    db.close();
  });

  it('opens read-only without being able to write', () => {
    const file = path.join(tempDir(), 'store.db');
    const rw = openStore(file);
    migrate(rw, { appVersion: '0.1.0+test' });
    rw.close();
    const ro = openStore(file, { readonly: true });
    expect(() =>
      ro.exec("insert into register(register_id,name,number,active) values ('r','R',1,1)"),
    ).toThrow(/readonly/i);
    ro.close();
  });
});

describe('audit_entry is append-only (data-model.md audit_entry, FR-031)', () => {
  it('rejects UPDATE and DELETE', () => {
    const db = freshStore();
    db.prepare(
      `insert into audit_entry(seq,entry_id,at_utc,business_time,clock_anomaly,event,result,detail_json,prev_hash,hash)
       values (@seq,@entry_id,@at_utc,@business_time,@clock_anomaly,@event,@result,@detail_json,@prev_hash,@hash)`,
    ).run(auditRow);
    expect(() => db.exec("update audit_entry set reason = 'x' where seq = 1")).toThrow(
      /append-only/,
    );
    expect(() => db.exec('delete from audit_entry where seq = 1')).toThrow(/append-only/);
    expect(db.prepare('select count(*) as n from audit_entry').get()).toEqual({ n: 1 });
    db.close();
  });

  it('accepts only known event codes and results', () => {
    const db = freshStore();
    const ins = db.prepare(
      `insert into audit_entry(seq,entry_id,at_utc,business_time,clock_anomaly,event,result,detail_json,prev_hash,hash)
       values (@seq,@entry_id,@at_utc,@business_time,@clock_anomaly,@event,@result,@detail_json,@prev_hash,@hash)`,
    );
    expect(() => ins.run({ ...auditRow, event: 'audit.deleted' })).toThrow(/CHECK/);
    expect(() => ins.run({ ...auditRow, result: 'maybe' })).toThrow(/CHECK/);
    db.close();
  });
});

describe('operation_result (data-model.md operation_result.op_id)', () => {
  it('stores each op_id once', () => {
    const db = freshStore();
    const ins = db.prepare(
      `insert into operation_result(op_id,type,request_hash,status,result_json,committed_at_utc)
       values ('01900000-0000-7000-8000-0000000000aa','auth.lock',?,'ok','{}','2026-12-10T00:00:00.000Z')`,
    );
    ins.run('a'.repeat(64));
    expect(() => ins.run('b'.repeat(64))).toThrow(/UNIQUE|PRIMARY KEY/);
    db.close();
  });
});

describe('schema constraints (T017)', () => {
  it('keeps exactly one store_meta row with immutable id and kind', () => {
    const db = freshStore();
    const ins = db.prepare(
      `insert into store_meta(store_id,kind,business_name,address,tax_registration,fiscal_status,currency,timezone,idle_lock_minutes,created_utc,setup_completed)
       values (?, 'real', 'Store', 'Address', 'unconfirmed', 'not_activated', 'PHP', 'Asia/Manila', 5, '2026-12-10T00:00:00.000Z', 1)`,
    );
    ins.run('s1');
    expect(() => ins.run('s2')).toThrow(/one store_meta row/);
    expect(() => db.exec("update store_meta set kind = 'training'")).toThrow(/immutable/);
    expect(() => db.exec("update store_meta set store_id = 'x'")).toThrow(/immutable/);
    expect(() => db.exec('update store_meta set idle_lock_minutes = 31')).toThrow(/CHECK/);
    expect(() => db.exec("update store_meta set branch_code = '12'")).toThrow(/CHECK/);
    db.exec('update store_meta set idle_lock_minutes = 30');
    db.close();
  });

  it('protects the last active owner (FR-024)', () => {
    const db = freshStore();
    const ins = db.prepare(
      `insert into app_user(user_id,username,display_name,role,secret_kind,secret_hash,active,failed_count,created_utc,updated_utc)
       values (?,?,?,?,?,'x',1,0,'t','t')`,
    );
    ins.run('u1', 'owner1', 'Owner', 'owner', 'password');
    ins.run('u2', 'cashier1', 'Cashier', 'cashier', 'pin');
    expect(() => db.exec("update app_user set active = 0 where user_id = 'u1'")).toThrow(
      /last active owner/,
    );
    expect(() => db.exec("update app_user set role = 'manager' where user_id = 'u1'")).toThrow(
      /last active owner/,
    );
    ins.run('u3', 'owner2', 'Owner 2', 'owner', 'password');
    db.exec("update app_user set active = 0 where user_id = 'u1'");
    expect(() => ins.run('u4', 'Bad Name', 'X', 'cashier', 'pin')).toThrow(/CHECK/);
    expect(() => ins.run('u5', 'cash2', 'X', 'cashier', 'password')).toThrow(/CHECK/);
    db.close();
  });

  it('allows one unconsumed recovery code and one active register', () => {
    const db = freshStore();
    db.exec(
      `insert into recovery_code(code_id,code_hash,issued_utc,failed_count) values ('c1','h','t',0)`,
    );
    expect(() =>
      db.exec(
        `insert into recovery_code(code_id,code_hash,issued_utc,failed_count) values ('c2','h','t',0)`,
      ),
    ).toThrow(/UNIQUE/);
    db.exec(`insert into register(register_id,name,number,active) values ('r1','Counter 1',1,1)`);
    expect(() =>
      db.exec(`insert into register(register_id,name,number,active) values ('r2','Counter 2',2,1)`),
    ).toThrow(/UNIQUE/);
    expect(() =>
      db.exec(
        `insert into register(register_id,name,number,active) values ('r3','Counter 3',100,0)`,
      ),
    ).toThrow(/CHECK/);
    db.close();
  });
});
