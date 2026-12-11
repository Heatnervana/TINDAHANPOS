// T035: the spec's permission matrix, cell by cell, through the trusted service (SC-004, AC-202).
// The rows are read from spec.md, so a change to the matrix changes this test. Cells whose commands
// arrive with later stories are listed as todo with the story that delivers them.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { COMMAND_TYPES } from '@tindahanpos/contracts';
import { OVERRIDE_RULES } from '@tindahanpos/domain';
import { describe, expect, it } from 'vitest';
import { approvalHash, openTrainingStore } from '../src/index.ts';
import { tempDir } from './helpers.ts';
import {
  OWNER_PASSWORD,
  PASSWORDS,
  PINS,
  realStore,
  type Fixture,
  type Response,
} from './store-fixture.ts';

type Role = 'owner' | 'manager' | 'cashier';
const ROLES: Role[] = ['owner', 'manager', 'cashier'];

interface Row {
  label: string;
  cells: Record<Role | 'override', string>;
}

function readMatrix(): Row[] {
  const spec = readFileSync(
    path.resolve(import.meta.dirname, '../../../specs/001-store-foundation/spec.md'),
    'utf8',
  );
  const section = spec.slice(spec.indexOf('### Permission matrix'), spec.indexOf('### Edge Cases'));
  return section
    .split('\n')
    .filter((l) => l.startsWith('| ') && !l.startsWith('| Operation') && !l.startsWith('|---'))
    .map((l) => {
      const [label = '', owner = '', manager = '', cashier = '', override = ''] = l
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim());
      return { label, cells: { owner, manager, cashier, override } };
    });
}

type Probe = (
  fx: Fixture,
  ids: ReturnType<Fixture['staff']>,
  token: string,
  role: Role,
) => Response[];

const ownSecret = (role: Role) =>
  role === 'owner' ? OWNER_PASSWORD : role === 'manager' ? PASSWORDS.manager : PINS.cashier;
const newOwnSecret = (role: Role) => (role === 'cashier' ? '4321' : 'changed-pass-9');

/** Matrix row → the commands that exercise it. Each probe runs on a fresh store. */
const PROBES: Record<string, Probe | { todo: string }> = {
  'Sign in / lock / unlock own session': (fx, ids, token, role) => [
    fx.w('auth.lock', {}, token),
    fx.w('auth.unlock', { userId: ids[role], secret: ownSecret(role) }, token),
  ],
  'Create / deactivate / change role of users': (fx, ids, token) => [
    fx.w(
      'user.create',
      { displayName: 'New Person', username: 'newperson', role: 'cashier', secret: '5555' },
      token,
    ),
    fx.w('user.setActive', { userId: ids.cashier2, active: false }, token),
    fx.w('user.update', { userId: ids.manager2, role: 'owner' }, token),
  ],
  'Reset cashier PIN': (fx, ids, token) => [
    fx.w('user.resetSecret', { userId: ids.cashier2, newSecret: '9876' }, token),
  ],
  'Reset manager password': (fx, ids, token) => [
    fx.w('user.resetSecret', { userId: ids.manager2, newSecret: 'reset-manager-9' }, token),
  ],
  'Change own password / PIN': (fx, _ids, token, role) => [
    fx.w('auth.changeOwnSecret', { current: ownSecret(role), next: newOwnSecret(role) }, token),
  ],
  'Edit business/register details': (fx, _ids, token) => [
    fx.w('settings.update', { business: { name: 'Renamed Store', address: 'New address' } }, token),
    fx.w('settings.update', { register: { name: 'Front counter', number: 2 } }, token),
  ],
  'Change idle lock period': (fx, _ids, token) => [
    fx.w('settings.update', { idleLockMinutes: 10 }, token),
  ],
  'View / filter audit history': (fx, _ids, token) => [fx.r('audit.query', { page: 0 }, token)],
  'Export audit history': (fx, _ids, token) => [
    fx.w('audit.export', { filter: {}, destinationPath: path.join(tempDir(), 'audit.csv') }, token),
  ],
  'Back up now': (fx, _ids, token) => [fx.w('backup.now', { destinationDir: tempDir() }, token)],
  'Diagnostics view / support bundle': (fx, _ids, token) => [
    fx.r('diag.summary', {}, token),
    fx.w('diag.exportBundle', { destinationDir: tempDir() }, token),
  ],
  // No sign-in exists in recovery mode, so there is no role to probe: diag.test.ts "recovery mode
  // (AC-802)" runs it through the service host with no session.
  'Recovery mode (no sign-in possible): diagnostics + support bundle': {
    todo: 'no roles in recovery mode; covered by diag.test.ts (AC-802)',
  },
  'Open / reset / delete training store (`fiscal_status = not_activated` only)': (
    fx,
    _ids,
    token,
  ) => {
    const deps = { root: fx.root, appVersion: '0.1.0+test', clock: fx.clock };
    const first = openTrainingStore(deps);
    const responses = [fx.w('training.reset', { storeId: first.storeId }, token)];
    const current = openTrainingStore(deps).storeId;
    responses.push(fx.w('training.delete', { storeId: current }, token));
    // Last: opening training ends this window's real-store session (a switch).
    responses.push(fx.w('setup.openTraining', {}, token));
    return responses;
  },
};

/** The command a cashier would ask a manager to approve, per matrix row (override column). */
const OVERRIDE_CASES: Record<
  string,
  { kind: 'R' | 'W'; type: string; payload: Record<string, unknown> }
> = {
  'Create / deactivate / change role of users': {
    kind: 'W',
    type: 'user.create',
    payload: { displayName: 'New Person', username: 'newperson', role: 'cashier', secret: '5555' },
  },
  'Reset cashier PIN': { kind: 'W', type: 'user.resetSecret', payload: { newSecret: '9876' } },
  'Reset manager password': {
    kind: 'W',
    type: 'user.resetSecret',
    payload: { newSecret: 'reset-manager-9' },
  },
  'Edit business/register details': {
    kind: 'W',
    type: 'settings.update',
    payload: { business: { name: 'Renamed Store', address: 'New address' } },
  },
  'Change idle lock period': {
    kind: 'W',
    type: 'settings.update',
    payload: { idleLockMinutes: 10 },
  },
  'View / filter audit history': { kind: 'R', type: 'audit.query', payload: { page: 0 } },
  'Export audit history': {
    kind: 'W',
    type: 'audit.export',
    payload: { filter: {}, destinationPath: 'C:\\not-written\\audit.csv' },
  },
  'Back up now': { kind: 'W', type: 'backup.now', payload: { destinationDir: 'C:\\not-written' } },
  'Diagnostics view / support bundle': {
    kind: 'W',
    type: 'diag.exportBundle',
    payload: { destinationDir: 'C:\\not-written' },
  },
  'Open / reset / delete training store (`fiscal_status = not_activated` only)': {
    kind: 'W',
    type: 'setup.openTraining',
    payload: {},
  },
};

/**
 * A cashier asks the manager. ✓: the approved action runs once. ✗: no approval can be given, or the
 * one given does not let the action run.
 */
function overrideProbe(label: string, allowed: boolean) {
  const c = OVERRIDE_CASES[label];
  if (!c) throw new Error(`no override case for ${label}`);
  const fx = realStore();
  const ids = fx.staff();
  const cashier = fx.signIn(ids.cashier, PINS.cashier, 2);
  const payload =
    c.type === 'user.resetSecret' ? { ...c.payload, userId: ids.cashier2 } : c.payload;
  const target = OVERRIDE_RULES[c.type]?.target ?? 'none';
  const asked = fx.w(
    'override.request',
    {
      operation: c.type,
      target,
      requestHash: approvalHash(c.type, payload),
      approver: { userId: ids.manager, secret: PASSWORDS.manager },
      reason: 'Matrix check',
    },
    cashier,
    2,
  );
  if (asked.status !== 'ok') {
    expect(allowed).toBe(false);
    expect(asked).toMatchObject({ error: { code: 'VALIDATION' } });
    return;
  }
  const approvalId = (asked.result as { approvalId: string }).approvalId;
  const run = c.kind === 'R' ? fx.r : fx.w;
  const res = run(c.type, { ...payload, approvalId }, cashier, 2);
  if (allowed) expect(res).toMatchObject({ status: 'ok' });
  else expect(res).toMatchObject({ status: 'rejected' });
}

describe('permission matrix (spec.md), every cell through the service', () => {
  const rows = readMatrix();

  it('the matrix has the rows this test knows about', () => {
    expect(rows.map((r) => r.label).sort()).toEqual(
      [...Object.keys(PROBES), 'Delete real-store business data'].sort(),
    );
  });

  it('Delete real-store business data: no command exists for it in S1 (OD-105)', () => {
    const deleting = COMMAND_TYPES.filter((t) => /delete|purge|wipe|erase|drop/i.test(t));
    expect(deleting).toEqual(['training.delete']);
  });

  for (const row of rows) {
    const probe = PROBES[row.label];
    if (!probe) continue;
    describe(row.label, () => {
      for (const role of ROLES) {
        const cell = row.cells[role];
        if (typeof probe !== 'function') {
          it.todo(`${role} ${cell}: ${probe.todo}`);
          continue;
        }
        it(`${role} ${cell}`, () => {
          const fx = realStore();
          const ids = fx.staff();
          const token = fx.signIn(ids[role], ownSecret(role));
          const before = fx.snapshot();
          const auditBefore = fx.audit().length;
          const responses = probe(fx, ids, token, role);
          if (cell === '✓') {
            for (const res of responses) expect(res).toMatchObject({ status: 'ok' });
          } else {
            expect(cell).toBe('✗');
            for (const res of responses)
              expect(res).toMatchObject({
                status: 'rejected',
                error: { code: 'PERMISSION_DENIED' },
              });
            expect(fx.snapshot()).toBe(before); // nothing changed
            const denials = fx
              .audit()
              .slice(auditBefore)
              .filter((a) => a.event === 'permission.denied');
            expect(denials).toHaveLength(responses.length);
            for (const d of denials) {
              expect(d.actor_user_id).toBe(ids[role]);
              expect(d.result).toBe('denied');
              expect(JSON.parse(d.detail_json)).toHaveProperty('operation');
            }
          }
        });
      }
      const override = row.cells.override;
      if (override === '✓' || override === '✗' || override.startsWith('✓')) {
        it(`cashier + manager override ${override}`, () =>
          overrideProbe(row.label, override.startsWith('✓')));
      }
    });
  }
});
