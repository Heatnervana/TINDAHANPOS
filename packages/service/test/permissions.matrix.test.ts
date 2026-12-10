// T035: the spec's permission matrix, cell by cell, through the trusted service (SC-004, AC-202).
// The rows are read from spec.md, so a change to the matrix changes this test. Cells whose commands
// arrive with later stories are listed as todo with the story that delivers them.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { COMMAND_TYPES } from '@tindahanpos/contracts';
import { describe, expect, it } from 'vitest';
import { openTrainingStore } from '../src/index.ts';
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
  'View / filter audit history': { todo: 'audit.query arrives with US4 (T052+)' },
  'Export audit history': { todo: 'audit.export arrives with US4' },
  'Back up now': { todo: 'backup.now arrives with US7' },
  'Diagnostics view / support bundle': { todo: 'diag.* arrive with US8' },
  'Recovery mode (no sign-in possible): diagnostics + support bundle': {
    todo: 'recovery-mode diagnostics arrive with US8',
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

const OVERRIDE_TODO = 'manager override (override.request) arrives with US3';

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
        it.todo(`cashier + manager override ${override}: ${OVERRIDE_TODO}`);
      }
    });
  }
});
