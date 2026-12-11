// T067 / US8: diagnostics and the support bundle (AC-801, AC-802; FR-050–FR-052). The bundle is
// scanned by tools/scan-bundle.ts: no secret, hash, recovery code or profile path may be in it.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { newUuidV7 } from '@tindahanpos/contracts';
import { manilaBusinessDate } from '@tindahanpos/domain';
import { MIGRATIONS } from '@tindahanpos/store-sqlite';
import { describe, expect, it } from 'vitest';
import { scanBundle } from '../../../tools/scan-bundle.ts';
import type { AppStatus } from '../src/commands/app-status.ts';
import { diagSummary, type DiagEnv } from '../src/diag.ts';
import { tempDir } from './helpers.ts';
import { boot } from './host-harness.ts';
import { OWNER_PASSWORD, PASSWORDS, PINS, realStore } from './store-fixture.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

function setup() {
  const fx = realStore();
  const ids = fx.staff();
  const owner = fx.signIn(fx.ownerId, OWNER_PASSWORD, 1);
  const manager = fx.signIn(ids.manager, PASSWORDS.manager, 2);
  const cashier = fx.signIn(ids.cashier, PINS.cashier, 3);
  return { fx, ids, owner, manager, cashier };
}

type Summary = {
  appVersion: string;
  buildId: string;
  schemaVersion: number | null;
  storeId: string | null;
  dataLocation: string;
  freeBytes: number;
  lastIntegrityCheckUtc: string | null;
  lastBackupUtc: string | null;
};

describe('diag.summary (FR-050, FR-052)', () => {
  it('shows versions, store, data location, free space, last check and last backup', () => {
    const { fx, owner, manager } = setup();
    const first = fx.r('diag.summary', {}, manager, 2);
    expect(first).toMatchObject({
      status: 'ok',
      result: {
        appVersion: '0.1.0+test',
        buildId: expect.any(String),
        schemaVersion: MIGRATIONS.length,
        storeId: fx.storeId,
        dataLocation: fx.root,
        lastIntegrityCheckUtc: null,
        lastBackupUtc: null,
      },
    });
    expect((first.result as Summary).freeBytes).toBeGreaterThan(0);
    fx.w('audit.verifyChain', {}, owner, 1);
    fx.w('backup.now', { destinationDir: tempDir() }, owner, 1);
    const after = fx.r('diag.summary', {}, owner, 1).result as Summary;
    expect(after.lastIntegrityCheckUtc).toEqual(expect.any(String));
    expect(after.lastBackupUtc).toEqual(expect.any(String));
  });

  it('a cashier is refused both, and the refusal is audited', () => {
    const { fx, cashier } = setup();
    expect(fx.r('diag.summary', {}, cashier, 3)).toMatchObject({
      error: { code: 'PERMISSION_DENIED' },
    });
    const dir = tempDir();
    expect(fx.w('diag.exportBundle', { destinationDir: dir }, cashier, 3)).toMatchObject({
      error: { code: 'PERMISSION_DENIED' },
    });
    expect(readdirSync(dir)).toEqual([]);
    expect(fx.lastAudit()).toMatchObject({ event: 'permission.denied' });
  });
});

describe('diag.exportBundle (AC-801)', () => {
  it('writes versions, environment, checks and 7 days of logs, with no secret, and audits it', () => {
    const { fx, manager } = setup();
    // Logs as the service writes them: today, 6 days ago (kept) and 10 days ago (left out). One line
    // carries the profile path, as a stack trace could.
    const logs = path.join(fx.root, 'logs');
    mkdirSync(logs, { recursive: true });
    const now = fx.clock.nowMs();
    const day = (ago: number) => `app-${manilaBusinessDate(now - ago * DAY_MS)}.log`;
    // Written as the Logger writes: one JSON line, so each path is escaped once in the file and twice
    // in the bundle (review F1). One path is under this PC's profile, one under another account
    // whose name has spaces.
    const stack = `at ${path.join(os.homedir(), 'x.js')}\nat C:\\Users\\Juan Dela Cruz\\AppData\\y.js`;
    writeFileSync(
      path.join(logs, day(0)),
      `${JSON.stringify({ level: 'error', msg: 'command failed', stack })}\n`,
    );
    writeFileSync(path.join(logs, day(6)), '{"level":"info","msg":"six days ago"}\n');
    writeFileSync(path.join(logs, day(10)), '{"level":"info","msg":"ten days ago"}\n');

    const dir = tempDir();
    const res = fx.w('diag.exportBundle', { destinationDir: dir }, manager, 2);
    expect(res).toMatchObject({ status: 'ok', result: { path: expect.any(String) } });
    const file = (res.result as { path: string }).path;
    expect(path.dirname(file)).toBe(dir);
    expect(path.basename(file)).toMatch(/^tindahanpos-support-\d{8}-\d{6}\.json$/);
    expect(readdirSync(dir)).toEqual([path.basename(file)]);

    const text = readFileSync(file, 'utf8');
    const bundle = JSON.parse(text) as {
      summary: Summary;
      environment: Record<string, unknown>;
      checks: { opened: boolean; quickCheck: string; auditChain: { ok: boolean } };
      logs: Record<string, string>;
    };
    expect(bundle.summary.storeId).toBe(fx.storeId);
    expect(bundle.environment).toMatchObject({
      platform: process.platform,
      node: expect.any(String),
    });
    expect(bundle.checks).toMatchObject({
      opened: true,
      quickCheck: 'ok',
      auditChain: { ok: true },
    });
    expect(Object.keys(bundle.logs).sort()).toEqual([day(0), day(6)].sort());
    expect(bundle.logs[day(0)]).toContain('%USERPROFILE%');
    expect(text).not.toMatch(/Juan|Dela Cruz/);
    // The home folder in any escaping, case-insensitive (the folder name is the account name).
    const parts = os
      .homedir()
      .split(/[\\/]+/)
      .filter(Boolean);
    const anyEscaping = new RegExp(
      parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(String.raw`(?:\\+|\/)`),
      'i',
    );
    expect(text).not.toMatch(anyEscaping);

    expect(
      scanBundle(text, [OWNER_PASSWORD, PASSWORDS.manager, PASSWORDS.manager2, fx.recoveryCode]),
    ).toEqual([]);
    expect(fx.lastAudit()).toMatchObject({ event: 'diag.bundle_exported', result: 'ok' });
  });

  it('a missing folder → DEST_UNWRITABLE, audited as failed, nothing written', () => {
    const { fx, owner } = setup();
    const gone = path.join(tempDir(), 'gone');
    expect(fx.w('diag.exportBundle', { destinationDir: gone }, owner, 1)).toMatchObject({
      error: { code: 'DEST_UNWRITABLE' },
    });
    expect(existsSync(gone)).toBe(false);
    expect(fx.lastAudit()).toMatchObject({ event: 'diag.bundle_exported', result: 'failed' });
  });

  it('a retry with the same opId returns the stored result and writes no second file', () => {
    const { fx, owner } = setup();
    const dir = tempDir();
    const opId = newUuidV7();
    const send = () =>
      fx.send(
        { opId, type: 'diag.exportBundle', v: 1, payload: { destinationDir: dir }, session: owner },
        1,
      );
    const first = send();
    expect(send()).toEqual(first);
    expect(readdirSync(dir)).toHaveLength(1);
  });
});

describe('recovery mode (AC-802)', () => {
  it('anyone at the PC gets the summary and the bundle; the damaged file is never opened for writing', async () => {
    const root = tempDir();
    const storeId = newUuidV7();
    const storeDir = path.join(root, 'stores', storeId);
    mkdirSync(storeDir, { recursive: true });
    const storeFile = path.join(storeDir, 'store.db');
    writeFileSync(storeFile, 'this is not sqlite'.repeat(100));
    mkdirSync(path.join(root, 'config'), { recursive: true });
    writeFileSync(
      path.join(root, 'config', 'machine.json'),
      JSON.stringify({ activeStoreId: storeId }),
    );
    const hash = () => createHash('sha256').update(readFileSync(storeFile)).digest('hex');
    const before = hash();

    const { send } = await boot(root);
    expect(await send({ type: 'app.status', v: 1, payload: {} })).toMatchObject({
      result: { mode: 'recovery' },
    });
    expect(await send({ type: 'diag.summary', v: 1, payload: {} })).toMatchObject({
      status: 'ok',
      result: { appVersion: '0.1.0', buildId: '0.1.0+dev.abc1234', dataLocation: root },
    });
    const dir = tempDir();
    const res = await send({
      opId: newUuidV7(),
      type: 'diag.exportBundle',
      v: 1,
      payload: { destinationDir: dir },
    });
    expect(res).toMatchObject({ status: 'ok' });
    const text = readFileSync((res.result as { path: string }).path, 'utf8');
    expect(JSON.parse(text)).toMatchObject({
      status: { mode: 'recovery' },
      checks: { opened: false, storeFileBytes: 1800 },
    });
    expect(scanBundle(text)).toEqual([]);
    expect(hash()).toBe(before);
    const machine = () => readFileSync(path.join(root, 'machine-audit.log'), 'utf8');
    expect(machine()).toContain('"diag.bundle_exported"');
    // The store ID comes from the store's folder, since the store is not opened (review).
    expect(JSON.parse(text)).toMatchObject({ summary: { storeId } });
  });

  it('a retry with the same opId gets the first answer and writes no second file (review F6)', async () => {
    const root = tempDir();
    const storeDir = path.join(root, 'stores', newUuidV7());
    mkdirSync(storeDir, { recursive: true });
    writeFileSync(path.join(storeDir, 'store.db'), 'this is not sqlite'.repeat(100));
    mkdirSync(path.join(root, 'config'), { recursive: true });
    writeFileSync(
      path.join(root, 'config', 'machine.json'),
      JSON.stringify({ activeStoreId: path.basename(storeDir) }),
    );
    const { send } = await boot(root);
    const dir = tempDir();
    const opId = newUuidV7();
    const exportTo = (destinationDir: string) =>
      send({ opId, type: 'diag.exportBundle', v: 1, payload: { destinationDir } });
    const first = await exportTo(dir);
    expect(first).toMatchObject({ status: 'ok' });
    expect(await exportTo(dir)).toEqual(first);
    expect(readdirSync(dir)).toHaveLength(1);
    expect(await exportTo(tempDir())).toMatchObject({ error: { code: 'OP_ID_CONFLICT' } });
    const exported = readFileSync(path.join(root, 'machine-audit.log'), 'utf8')
      .split('\n')
      .filter((l) => l.includes('diag.bundle_exported'));
    expect(exported).toHaveLength(1);
  });
});

describe('diagSummary (FR-050)', () => {
  const env = (kind: 'real' | 'training', atStart: string | null): DiagEnv => ({
    appVersion: '0.1.0',
    buildId: 'b',
    dataDir: tempDir(),
    freeBytes: () => 1,
    lastStartupCheckUtc: () => atStart,
    status: () => ({ store: { kind } }) as unknown as AppStatus,
  });

  it('the last data check is the later of the start checks and an audited check', () => {
    const { fx, owner } = setup();
    expect(diagSummary(env('real', '2026-12-01T00:00:00.000Z'), fx.db).lastIntegrityCheckUtc).toBe(
      '2026-12-01T00:00:00.000Z',
    );
    fx.w('audit.verifyChain', {}, owner, 1);
    const audited = diagSummary(env('real', null), fx.db).lastIntegrityCheckUtc;
    expect(audited).toEqual(expect.any(String));
    expect(diagSummary(env('real', '2000-01-01T00:00:00.000Z'), fx.db).lastIntegrityCheckUtc).toBe(
      audited,
    );
    // The start checks are of the real store; the training store shows only its own.
    expect(
      diagSummary(env('training', '2099-01-01T00:00:00.000Z'), fx.db).lastIntegrityCheckUtc,
    ).toBe(audited);
  });
});
