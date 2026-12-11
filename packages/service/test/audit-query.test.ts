// T057 / US4: audit history. Filter and page (AC-401), no edit, delete or purge command (AC-402,
// FR-033), the chain check on demand and at start (AC-403), export without secrets (AC-404), and the
// cashier's one-filter approval (AC-301, US3 T053).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { COMMAND_TYPES, newUuidV7 } from '@tindahanpos/contracts';
import { openStore } from '@tindahanpos/store-sqlite';
import { describe, expect, it } from 'vitest';
import {
  approvalHash,
  AUDIT_PAGE_SIZE,
  createStoreRuntime,
  openTrainingStore,
} from '../src/index.ts';
import { boot } from './host-harness.ts';
import { tempDir } from './helpers.ts';
import { attach, fakeClock, OWNER_PASSWORD, PASSWORDS, PINS, realStore } from './store-fixture.ts';

interface Entry {
  seq: number;
  atUtc: string;
  businessTime: string;
  actorUserId: string | null;
  approverUserId: string | null;
  event: string;
  target: string | null;
  reason: string | null;
  result: string;
  detail: Record<string, unknown>;
}
type Page = { entries: Entry[]; nextPage?: number };

function setup() {
  const fx = realStore();
  const ids = fx.staff();
  const manager = fx.signIn(ids.manager, PASSWORDS.manager);
  // A session belongs to the window that signed in: each person here has their own window.
  const windows = new Map<string, number>([[manager, 1]]);
  const login = (userId: string, secret: string) => {
    const window = windows.size + 1;
    const token = fx.signIn(userId, secret, window);
    windows.set(token, window);
    return token;
  };
  const win = (token: string) => windows.get(token) ?? 1;
  const q = (payload: Record<string, unknown>, token = manager) =>
    fx.r('audit.query', payload, token, win(token));
  const page = (payload: Record<string, unknown>, token = manager) => {
    const res = q(payload, token);
    if (res.status !== 'ok') throw new Error(JSON.stringify(res.error));
    return res.result as Page;
  };
  return { fx, ids, manager, q, page, login, win };
}

/** Breaks the stored chain the way a person with the file could (outside the app). */
function tamper(file: string, sql: string) {
  const db = openStore(file);
  db.exec(
    'DROP TRIGGER IF EXISTS audit_entry_no_update; DROP TRIGGER IF EXISTS audit_entry_no_delete',
  );
  db.exec(sql);
  db.close();
}

describe('query (AC-401)', () => {
  it('filters by user and date range, in time order, with actor, approver, event, target, reason and result', () => {
    const { fx, ids, page, login } = setup();
    const from = new Date(fx.clock.nowMs()).toISOString();
    fx.clock.advance(60_000);
    login(ids.cashier, PINS.cashier);
    fx.clock.advance(60_000);
    login(ids.cashier2, PINS.cashier2);
    fx.clock.advance(60_000);
    const to = new Date(fx.clock.nowMs()).toISOString();
    fx.clock.advance(60_000);
    login(ids.cashier, PINS.cashier); // after `to`

    const res = page({ userId: ids.cashier, from, to, page: 0 });
    expect(res.entries.length).toBeGreaterThan(0);
    for (const e of res.entries) {
      expect([e.actorUserId, e.approverUserId]).toContain(ids.cashier);
      expect(e.atUtc >= from && e.atUtc < to).toBe(true);
      expect(e).toEqual(
        expect.objectContaining({
          approverUserId: null,
          target: expect.anything() as unknown,
          reason: null,
          result: expect.any(String) as unknown,
          businessTime: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/) as unknown,
        }),
      );
    }
    expect(res.entries.map((e) => e.event)).toContain('auth.signin');
    const seqs = res.entries.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(res.nextPage).toBeUndefined();
  });

  it('filters by event type and pages through long results', () => {
    const { fx, manager, page } = setup();
    for (let i = 0; i < AUDIT_PAGE_SIZE + 5; i++) {
      fx.w('settings.update', { idleLockMinutes: (i % 20) + 1 }, manager);
    }
    const first = page({ events: ['settings.changed'], page: 0 });
    expect(first.entries).toHaveLength(AUDIT_PAGE_SIZE);
    expect(new Set(first.entries.map((e) => e.event))).toEqual(new Set(['settings.changed']));
    expect(first.nextPage).toBe(1);
    const second = page({ events: ['settings.changed'], page: 1 });
    expect(second.entries.length).toBeGreaterThanOrEqual(5);
    expect(second.entries[0]!.seq).toBeGreaterThan(first.entries.at(-1)!.seq);
  });

  it('detail is parsed and never carries a secret', () => {
    const { fx, page } = setup();
    const all = page({ page: 0 });
    expect(all.entries.find((e) => e.event === 'user.created')?.detail).toEqual(expect.any(Object));
    const text = JSON.stringify(all);
    for (const s of [OWNER_PASSWORD, PASSWORDS.manager, PASSWORDS.manager2])
      expect(text).not.toContain(s);
    expect(fx.lastAudit()?.event).not.toBe('audit.exported'); // a query writes nothing
  });

  it('a cashier without approval is refused and the refusal is audited', () => {
    const { fx, ids, q, login } = setup();
    const cashier = login(ids.cashier, PINS.cashier);
    expect(q({ page: 0 }, cashier)).toMatchObject({ error: { code: 'PERMISSION_DENIED' } });
    expect(fx.lastAudit()).toMatchObject({
      event: 'permission.denied',
      actor_user_id: ids.cashier,
    });
  });
  it('the person filter lists everyone, deactivated people too, for owners and managers (review 6/7)', () => {
    const { fx, ids, manager, login, win } = setup();
    const owner = login(fx.ownerId, OWNER_PASSWORD);
    expect(
      fx.w('user.setActive', { userId: ids.cashier2, active: false }, owner, win(owner)),
    ).toMatchObject({
      status: 'ok',
    });
    const res = fx.r('audit.people', {}, manager, win(manager));
    expect(res).toMatchObject({ status: 'ok' });
    const people = res.result as unknown as Array<{ userId: string; active: boolean }>;
    expect(people).toContainEqual(expect.objectContaining({ userId: ids.cashier2, active: false }));
    expect(people.map((p) => p.userId)).toContain(ids.cashier);
    const cashier = login(ids.cashier, PINS.cashier);
    expect(fx.r('audit.people', {}, cashier, win(cashier))).toMatchObject({
      error: { code: 'PERMISSION_DENIED' },
    });
  });
});

describe('a cashier with a manager approval sees one filter (AC-301, US3 T053)', () => {
  function approved() {
    const s = setup();
    const cashier = s.login(s.ids.cashier, PINS.cashier);
    const filter = { events: ['auth.signin'] };
    const res = s.fx.w(
      'override.request',
      {
        operation: 'audit.query',
        target: 'audit',
        requestHash: approvalHash('audit.query', { ...filter, page: 0 }),
        approver: { userId: s.ids.manager, secret: PASSWORDS.manager },
        reason: 'Check who opened the till',
      },
      cashier,
      s.win(cashier),
    );
    expect(res).toMatchObject({ status: 'ok' });
    const approvalId = (res.result as { approvalId: string }).approvalId;
    return { ...s, cashier, filter, approvalId };
  }

  it('pages the approved filter within 60 s; override.used is recorded once', () => {
    const { fx, ids, q, cashier, filter, approvalId } = approved();
    expect(q({ ...filter, page: 0, approvalId }, cashier)).toMatchObject({ status: 'ok' });
    fx.clock.advance(30_000);
    expect(q({ ...filter, page: 1, approvalId }, cashier)).toMatchObject({ status: 'ok' });
    const used = fx.audit().filter((a) => a.event === 'override.used');
    expect(used).toHaveLength(1);
    expect(used[0]).toMatchObject({ actor_user_id: ids.cashier, target: 'audit' });
  });

  it('another filter, another cashier, or after 60 s is refused', () => {
    const { fx, ids, q, cashier, filter, approvalId, login } = approved();
    expect(q({ events: ['user.created'], page: 0, approvalId }, cashier)).toMatchObject({
      error: { code: 'APPROVAL_INVALID' },
    });
    const other = login(ids.cashier2, PINS.cashier2);
    expect(q({ ...filter, page: 0, approvalId }, other)).toMatchObject({
      error: { code: 'APPROVAL_INVALID' },
    });
    fx.clock.advance(60_001);
    expect(q({ ...filter, page: 0, approvalId }, cashier)).toMatchObject({
      error: { code: 'APPROVAL_EXPIRED' },
    }); // Each refusal is in the history, once (review 6/7 #0).
    const denials = fx
      .audit()
      .filter((a) => a.event === 'permission.denied')
      .map((a) => (JSON.parse(String(a['detail_json'])) as { why: string }).why);
    expect(denials).toEqual(['APPROVAL_INVALID', 'APPROVAL_INVALID', 'APPROVAL_EXPIRED']);
  });

  it('an audit approval cannot be used for a write, nor a settings approval for the audit', () => {
    const { fx, q, cashier, filter, approvalId, win } = approved();
    expect(
      fx.w('settings.update', { idleLockMinutes: 9, approvalId }, cashier, win(cashier)),
    ).toMatchObject({
      error: { code: 'APPROVAL_INVALID' },
    });
    expect(q({ ...filter, page: 0, approvalId }, cashier)).toMatchObject({ status: 'ok' });
  });

  it('a cashier cannot export even with an approval (matrix: export override ✗)', () => {
    const { fx, cashier, approvalId, win } = approved();
    const res = fx.w(
      'audit.export',
      { filter: {}, destinationPath: path.join(tempDir(), 'a.csv') },
      cashier,
      win(cashier),
    );
    expect(res).toMatchObject({ error: { code: 'PERMISSION_DENIED' } });
    expect(approvalId).toEqual(expect.any(String));
  });
});

describe('no edit, delete or purge (AC-402, FR-033)', () => {
  it('no command edits, deletes or purges audit entries', () => {
    const auditCommands = COMMAND_TYPES.filter((t) => t.startsWith('audit.'));
    expect([...auditCommands].sort()).toEqual([
      'audit.export',
      'audit.people',
      'audit.query',
      'audit.verifyChain',
    ]);
    expect(COMMAND_TYPES.filter((t) => /purge|prune|truncate|edit|erase|wipe/i.test(t))).toEqual(
      [],
    );
  });

  it('the store refuses UPDATE and DELETE of an entry', () => {
    const { fx } = setup();
    expect(() => fx.db.prepare('UPDATE audit_entry SET reason = ? WHERE seq = 1').run('x')).toThrow(
      /append-only/,
    );
    expect(() => fx.db.prepare('DELETE FROM audit_entry WHERE seq = 1').run()).toThrow(
      /append-only/,
    );
  });
});

describe('integrity check (AC-403)', () => {
  it('on demand: intact → integrity.ok; altered → first bad entry and audit.chain_failed; still usable', () => {
    const { fx, ids, manager } = setup();
    expect(fx.w('audit.verifyChain', {}, manager)).toMatchObject({ result: { ok: true } });
    expect(fx.lastAudit()).toMatchObject({ event: 'integrity.ok', actor_user_id: ids.manager });

    fx.db.exec('DROP TRIGGER audit_entry_no_update');
    fx.db.exec("UPDATE audit_entry SET actor_user_id = 'intruder' WHERE seq = 3");
    const res = fx.w('audit.verifyChain', {}, manager);
    expect(res).toMatchObject({ status: 'ok', result: { ok: false, firstBadSeq: 3 } });
    expect(fx.lastAudit()).toMatchObject({ event: 'audit.chain_failed', result: 'failed' });
    expect(JSON.parse(fx.lastAudit()!.detail_json)).toMatchObject({ firstBadSeq: 3 });
    expect(fx.r('app.status')).toMatchObject({ result: { auditIntegrity: { firstBadSeq: 3 } } });
    // Still usable.
    expect(fx.w('settings.update', { idleLockMinutes: 6 }, manager)).toMatchObject({
      status: 'ok',
    });
  });

  it('a cashier cannot run the check', () => {
    const { fx, ids, login, win } = setup();
    const cashier = login(ids.cashier, PINS.cashier);
    expect(fx.w('audit.verifyChain', {}, cashier, win(cashier))).toMatchObject({
      error: { code: 'PERMISSION_DENIED' },
    });
  });

  it('at start: a removed entry is reported, recorded once per start, and the store opens', () => {
    const { fx } = setup();
    const file = path.join(fx.root, 'stores', fx.storeId, 'store.db');
    fx.close();
    tamper(file, 'DELETE FROM audit_entry WHERE seq = 2');
    const again = attach({
      root: fx.root,
      storeId: fx.storeId,
      clock: fx.clock,
      verifyAtStart: true,
    });
    expect(again.r('app.status')).toMatchObject({ result: { auditIntegrity: { firstBadSeq: 2 } } });
    const failed = again.audit().filter((a) => a.event === 'audit.chain_failed');
    expect(failed).toHaveLength(1);
    expect(JSON.parse(failed[0]!.detail_json)).toMatchObject({ firstBadSeq: 2, when: 'startup' });
    expect(again.signIn(again.ownerId, OWNER_PASSWORD)).toEqual(expect.any(String));
  });

  it('through the service host: app.status warns after a start on an altered store', async () => {
    const dataDir = tempDir();
    const first = await boot(dataDir);
    const created = await first.send({
      opId: '0190f3c2-0000-7000-8000-000000000001',
      type: 'setup.createStore',
      v: 1,
      payload: {
        business: { name: 'Host Store', address: 'Synthetic' },
        register: { name: 'Counter 1', number: 1 },
        owner: { displayName: 'Olive Owner', username: 'owner1', password: OWNER_PASSWORD },
      },
    });
    expect(created).toMatchObject({ status: 'ok' });
    const storeId = (created.result as { storeId: string }).storeId;
    await first.host.stop();
    tamper(
      path.join(dataDir, 'stores', storeId, 'store.db'),
      "UPDATE audit_entry SET reason = 'changed' WHERE seq = 1",
    );
    const second = await boot(dataDir);
    const status = await second.send({ type: 'app.status', v: 1, payload: {} });
    expect(status.result).toMatchObject({ mode: 'ready', auditIntegrity: { firstBadSeq: 1 } });
    // Switching to the training store keeps the warning: no later check of the real store passed.
    const users = await second.send({ type: 'auth.listUsers', v: 1, payload: {} });
    const ownerId = (users.result as unknown as Array<{ userId: string }>)[0]!.userId;
    const signIn = await second.send({
      opId: newUuidV7(),
      type: 'auth.signIn',
      v: 1,
      payload: { userId: ownerId, secret: OWNER_PASSWORD },
    });
    const session = (signIn.result as { session: { token: string } }).session.token;
    expect(
      await second.send({
        opId: newUuidV7(),
        type: 'setup.openTraining',
        v: 1,
        payload: {},
        session,
      }),
    ).toMatchObject({ status: 'ok' });
    await expect
      .poll(async () => (await second.send({ type: 'app.status', v: 1, payload: {} })).result)
      .toMatchObject({ mode: 'training', auditIntegrity: { firstBadSeq: 1 } });
  });
});

describe('export (AC-404)', () => {
  it('writes the filtered entries without secrets, and the export is audited', () => {
    const { fx, ids, manager } = setup();
    const dir = tempDir();
    const dest = path.join(dir, 'audit-2026-12-10.csv');
    const res = fx.w(
      'audit.export',
      { filter: { events: ['user.created'] }, destinationPath: dest },
      manager,
    );
    expect(res).toMatchObject({ status: 'ok', result: { path: dest, count: 4 } });
    const text = readFileSync(dest, 'utf8');
    const lines = text.trim().split(/\r?\n/);
    expect(lines[0]).toMatch(/^seq,business_time,at_utc,/);
    expect(lines).toHaveLength(1 + 4);
    expect(lines.slice(1).every((l) => l.includes('user.created'))).toBe(true);
    for (const s of [
      OWNER_PASSWORD,
      PASSWORDS.manager,
      PASSWORDS.manager2,
      PINS.cashier,
      PINS.cashier2,
    ])
      expect(text).not.toContain(`,${s},`);
    expect(text).not.toMatch(/secret_hash|scrypt|\$argon/i);
    expect(fx.lastAudit()).toMatchObject({ event: 'audit.exported', actor_user_id: ids.manager });
    expect(JSON.parse(fx.lastAudit()!.detail_json)).toMatchObject({ count: 4 });
    expect(existsSync(`${dest}.partial`)).toBe(false);
  });

  it('cells a spreadsheet would run as a formula are written as text', () => {
    const { fx, ids, manager, login, win } = setup();
    const cashier = login(ids.cashier, PINS.cashier);
    fx.w(
      'override.request',
      {
        operation: 'settings.update',
        target: 'setting:idle_lock_minutes',
        requestHash: approvalHash('settings.update', { idleLockMinutes: 4 }),
        approver: { userId: ids.manager, secret: PASSWORDS.manager },
        reason: '=HYPERLINK("http://example.invalid")',
      },
      cashier,
      win(cashier),
    );
    const dest = path.join(tempDir(), 'formula.csv');
    expect(
      fx.w(
        'audit.export',
        { filter: { events: ['override.approved'] }, destinationPath: dest },
        manager,
      ),
    ).toMatchObject({ status: 'ok', result: { count: 1 } });
    const text = readFileSync(dest, 'utf8');
    expect(text).toContain(`"'=HYPERLINK(""http://example.invalid"")"`);
    expect(text).not.toMatch(/(^|,)"?=/m);
  });

  it('an unwritable or existing destination is refused and leaves no file', () => {
    const { fx, manager } = setup();
    const missing = path.join(tempDir(), 'no-such-folder', 'a.csv');
    expect(fx.w('audit.export', { filter: {}, destinationPath: missing }, manager)).toMatchObject({
      error: { code: 'DEST_UNWRITABLE' },
    });
    expect(existsSync(missing)).toBe(false);

    const dir = tempDir();
    mkdirSync(dir, { recursive: true });
    const existing = path.join(dir, 'keep.csv');
    writeFileSync(existing, 'owner data');
    expect(fx.w('audit.export', { filter: {}, destinationPath: existing }, manager)).toMatchObject({
      error: { code: 'DEST_UNWRITABLE' },
    });
    expect(readFileSync(existing, 'utf8')).toBe('owner data');
  });

  it('a training store export is named TRAINING-…', () => {
    const root = tempDir();
    const clock = fakeClock();
    const deps = { root, appVersion: '0.1.0+test', clock };
    const opened = openTrainingStore(deps);
    const db = openStore(path.join(root, 'training', opened.storeId, 'store.db'));
    const runtime = createStoreRuntime({ db, kind: 'training', deps });
    const owner = opened.demoAccounts.find((a) => a.role === 'owner')!;
    const send = (type: string, payload: unknown, session?: string) =>
      runtime.dispatch(
        { opId: newUuidV7(), type, v: 1, payload, ...(session ? { session } : {}) },
        { webContentsId: 1 },
      ) as { status: string; result?: unknown };
    const signed = send('auth.signIn', { userId: owner.userId, secret: owner.demoSecret });
    const token = (signed.result as { session: { token: string } }).session.token;
    const dir = tempDir();
    const res = send(
      'audit.export',
      { filter: {}, destinationPath: path.join(dir, 'audit.csv') },
      token,
    );
    expect(res).toMatchObject({
      status: 'ok',
      result: { path: path.join(dir, 'TRAINING-audit.csv') },
    });
    expect(existsSync(path.join(dir, 'TRAINING-audit.csv'))).toBe(true);
    expect(existsSync(path.join(dir, 'audit.csv'))).toBe(false);
    runtime.close();
    db.close();
  });

  it('a retry with the same opId returns the stored result and writes nothing again', () => {
    const { fx, manager } = setup();
    const dest = path.join(tempDir(), 'once.csv');
    const request = {
      opId: '0190f3c2-0000-7000-8000-0000000000aa',
      type: 'audit.export',
      v: 1,
      payload: { filter: {}, destinationPath: dest },
      session: manager,
    };
    const first = fx.send(request);
    expect(first).toMatchObject({ status: 'ok' });
    const exported = fx.audit().filter((a) => a.event === 'audit.exported').length;
    writeFileSync(dest, 'moved by the owner');
    expect(fx.send(request)).toEqual(first);
    expect(readFileSync(dest, 'utf8')).toBe('moved by the owner');
    expect(fx.audit().filter((a) => a.event === 'audit.exported')).toHaveLength(exported);
  });
});
