// T057a / US4: the audit event catalogue. The codes in contracts/commands.md equal the contract's
// AUDIT_EVENT_CODES; every FR-030 category maps to codes in it, the rest are documented extras; and
// each code has an emitter in the service or the store, except those whose story is still to come.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { AUDIT_EVENT_CODES } from '@tindahanpos/contracts';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const read = (p: string) => readFileSync(path.join(ROOT, p), 'utf8');

/** FR-030's categories (its own words) → the codes that record them. */
const FR030: Record<string, string[]> = {
  'store creation': ['store.created'],
  'sign-in success/failure': ['auth.signin', 'auth.signin_failed'],
  'lock/unlock': ['session.locked', 'session.unlocked'],
  'user lifecycle and secret changes': [
    'user.created',
    'user.updated',
    'user.activated',
    'user.deactivated',
    'user.secret_reset',
    'user.secret_changed',
  ],
  'permission denials': ['permission.denied'],
  'overrides (approved/denied/cancelled)': [
    'override.approved',
    'override.denied',
    'override.cancelled',
  ],
  'setting changes': ['settings.changed'],
  upgrades: ['schema.upgraded', 'schema.upgrade_failed'],
  'integrity-check results': ['integrity.ok', 'integrity.failed', 'audit.chain_failed'],
  backups: ['backup.created', 'backup.failed'],
  exports: ['audit.exported', 'diag.bundle_exported'],
  'recovery-mode entry': ['recovery_mode.entered'],
  'data deletion': ['training.deleted'],
};

/** Codes beyond FR-030's list, each with why it exists. */
const EXTRAS: Record<string, string> = {
  'training.opened': 'training store lifecycle (AC-104)',
  'training.reset': 'training store lifecycle (AC-104)',
  'auth.locked_out': 'lockout after repeated failures (FR-021)',
  'session.ended': 'session end with its reason (AC-207)',
  'auth.signout': 'session end by the user',
  'auth.recovery_used': 'owner recovery (US5)',
  'auth.recovery_failed': 'owner recovery (US5)',
  'auth.recovery_reissued': 'owner recovery code re-issued (US5)',
  'override.used': 'the approved action ran (US3)',
  'clock.anomaly': 'PC clock jump (research R-11)',
  'service.restarted': 'service restart (machine audit)',
  'register.updated': 'register details changed',
  // S2 First Sale: FR-030 covers S1's categories; these record the selling records (S2 spec).
  'product.created': 'catalog change (S2 FR-005)',
  'product.updated': 'catalog change with before/after (S2 FR-005)',
  'shift.opened': 'shift lifecycle (S2 FR-010)',
  'shift.closed': 'shift lifecycle with count and variance (S2 FR-011)',
  'sale.completed': 'sale completion (S2 FR-024)',
  'receipt.reprinted': 'reprint (S2 FR-034)',
  'print.failed': 'print outcome (S2 FR-031)',
  'print.unknown': 'print outcome (S2 FR-031)',
};

/** Codes whose command arrives with a later story of this slice. */
const PENDING: Record<string, string> = {};

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.ts$/.test(name) ? [readFileSync(full, 'utf8')] : [];
  });
}

describe('audit event catalogue (T057a)', () => {
  it('contracts/commands.md lists exactly the contract codes', () => {
    const doc = read('specs/001-store-foundation/contracts/commands.md');
    const section = doc.slice(doc.indexOf('## Audit event codes'));
    const listed = (section.split('\n').find((l) => l.startsWith('`store.created`')) ?? '')
      .split(',')
      .map((c) =>
        c
          .trim()
          .replace(/[`.]+$/, '')
          .replace(/^`/, ''),
      );
    const s2 = read('specs/002-first-sale/contracts/commands.md');
    const s2Listed = (
      (s2.split('\n').find((l) => l.startsWith('`product.created`')) ?? '').split('. ')[0] ?? ''
    )
      .split(',')
      .map((c) => c.trim().replace(/`/g, ''));
    expect([...listed, ...s2Listed]).toEqual([...AUDIT_EVENT_CODES]);
  });

  it("every FR-030 category is in FR-030's text and maps to catalogue codes; the rest are documented extras", () => {
    const spec = read('specs/001-store-foundation/spec.md');
    const fr030 = spec.split('\n').find((l) => l.includes('**FR-030**')) ?? '';
    for (const phrase of Object.keys(FR030)) expect(fr030).toContain(phrase);
    const mapped = Object.values(FR030).flat();
    const codes = new Set<string>(AUDIT_EVENT_CODES);
    for (const code of mapped) expect(codes.has(code)).toBe(true);
    const rest = [...codes].filter((c) => !mapped.includes(c)).sort();
    expect(rest).toEqual(Object.keys(EXTRAS).sort());
  });

  it('each code is emitted by the service or the store, unless its story is still to come', () => {
    const code = [
      ...sources(path.join(ROOT, 'packages/service/src')),
      ...sources(path.join(ROOT, 'packages/store-sqlite/src')),
    ].join('\n');
    for (const event of AUDIT_EVENT_CODES) {
      const emitted = code.includes(`'${event}'`);
      // A pending code must not be emitted yet: when its story lands, this list shrinks.
      expect({ event, emitted }).toEqual({ event, emitted: !(event in PENDING) });
    }
  });
});
