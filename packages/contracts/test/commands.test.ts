// T011: the zod contract must match the reviewed contract document (contracts/commands.md).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AUDIT_EVENT_CODES,
  COMMAND_KINDS,
  COMMAND_TYPES,
  COMMANDS,
  ERROR_CODES,
  SECRET_PATHS,
  isUuidV7,
  newUuidV7,
  parseRequest,
  password,
  pin,
  secret,
} from '../src/index.ts';
import { displayName, username } from '../src/commands.ts';

const specDoc = (feature: string) =>
  readFileSync(
    path.resolve(import.meta.dirname, `../../../specs/${feature}/contracts/commands.md`),
    'utf8',
  );
const s1Doc = specDoc('001-store-foundation');
const s2Doc = specDoc('002-first-sale');
const doc = `${s1Doc}\n${s2Doc}`;

interface DocRow {
  type: string;
  kind: string;
  codes: string[];
}

function docRows(): DocRow[] {
  const rows: DocRow[] = [];
  for (const line of doc.split('\n')) {
    const m = /^\| `([a-z]+\.[A-Za-z]+)` \| (R\*|R|W) \|/.exec(line);
    if (!m?.[1] || !m[2]) continue;
    const cells = line.split(/(?<!\\)\|/).map((c) => c.trim());
    const rejection = cells[6] ?? '';
    const codes: string[] = [];
    for (const tick of rejection.match(/`[^`]+`/g) ?? []) {
      const parts = tick
        .slice(1, -1)
        .replace(/\{[^}]*\}/g, '')
        .split('\\|');
      const prefix = /^([A-Z]+_)/.exec(parts[0] ?? '')?.[1] ?? '';
      if (!/^[A-Z][A-Z_]+$/.test(parts[0] ?? '')) continue; // prose such as `integrity.ok` is not a code
      parts.forEach((p, i) => codes.push(i === 0 || p.includes('_') ? p : prefix + p));
    }
    rows.push({ type: m[1], kind: m[2], codes });
  }
  return rows;
}

function docAuditCodes(): string[] {
  const s1 = s1Doc.split('## Audit event codes (FR-030)')[1]?.split('\n\n')[0] ?? '';
  // S2 adds one line of codes; its next sentence only mentions an S1 code.
  const s2 = (s2Doc.split('\n').find((l) => l.startsWith('`product.created`')) ?? '').split(
    '. ',
  )[0];
  return [...`${s1}\n${s2}`.matchAll(/`([a-z_]+\.[a-z_]+)`/g)].map((m) => m[1] ?? '');
}

describe('command catalogue matches contracts/commands.md', () => {
  const rows = docRows();

  it('documents ~25+ commands', () => {
    expect(rows.length).toBeGreaterThanOrEqual(25);
  });

  it('has exactly the documented command types (the preload allow-list)', () => {
    expect([...COMMAND_TYPES].sort()).toEqual(rows.map((r) => r.type).sort());
    expect(Object.keys(COMMANDS).sort()).toEqual([...COMMAND_TYPES].sort());
  });

  it('uses the documented kind (W / R / R*) for every command', () => {
    for (const r of rows)
      expect([r.type, COMMAND_KINDS[r.type as keyof typeof COMMAND_KINDS]]).toEqual([
        r.type,
        r.kind,
      ]);
  });

  it('knows every documented rejection code', () => {
    const documented = new Set(rows.flatMap((r) => r.codes));
    for (const code of documented) expect(ERROR_CODES).toContain(code);
  });

  it('lists exactly the documented audit event codes', () => {
    expect([...AUDIT_EVENT_CODES].sort()).toEqual(docAuditCodes().sort());
  });
});

describe('envelope', () => {
  const opId = newUuidV7();

  it('generates time-ordered UUIDv7 ids', () => {
    const a = newUuidV7();
    const b = newUuidV7();
    expect(isUuidV7(a)).toBe(true);
    expect(isUuidV7('4b1d0a43-6a35-4b4e-9d2a-0a2a6a1e5e11')).toBe(false); // v4
    expect(a < b || a.slice(0, 13) === b.slice(0, 13)).toBe(true);
  });

  it('accepts a read query without opId', () => {
    const r = parseRequest({ type: 'app.status', v: 1, payload: {} });
    expect(r.ok).toBe(true);
  });

  it('requires an opId on write commands', () => {
    const r = parseRequest({ type: 'auth.lock', v: 1, session: 'x', payload: {} });
    expect(r).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('refuses an opId on read queries', () => {
    const r = parseRequest({ opId, type: 'app.status', v: 1, payload: {} });
    expect(r).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('refuses unknown command types and versions', () => {
    expect(parseRequest({ type: 'audit.delete', v: 1, payload: {} })).toMatchObject({
      ok: false,
      error: { code: 'UNKNOWN_COMMAND' },
    });
    expect(parseRequest({ type: 'app.status', v: 2, payload: {} })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION' },
    });
  });

  it('refuses extra envelope fields and non-object input', () => {
    expect(parseRequest({ type: 'app.status', v: 1, payload: {}, admin: true }).ok).toBe(false);
    expect(parseRequest('app.status').ok).toBe(false);
    expect(parseRequest(null).ok).toBe(false);
  });
});

describe('payload schemas (data-model.md validation summary)', () => {
  const ok = (type: keyof typeof COMMANDS, payload: unknown) =>
    COMMANDS[type].payload.safeParse(payload).success;

  it('setup.createStore enforces business, register and owner rules', () => {
    const good = {
      business: { name: 'Sari-Sari ni Aling Nena', address: 'Purok 3, Barangay Uno' },
      register: { name: 'Counter 1', number: 1 },
      owner: { displayName: 'Nena', username: 'nena', password: 'longenough' },
    };
    expect(ok('setup.createStore', good)).toBe(true);
    expect(ok('setup.createStore', { ...good, business: { ...good.business, name: '' } })).toBe(
      false,
    );
    expect(ok('setup.createStore', { ...good, register: { name: 'C', number: 100 } })).toBe(false);
    expect(ok('setup.createStore', { ...good, owner: { ...good.owner, username: 'Nena!' } })).toBe(
      false,
    );
    expect(ok('setup.createStore', { ...good, owner: { ...good.owner, password: 'short' } })).toBe(
      false,
    );
    expect(ok('setup.createStore', { ...good, owner: { ...good.owner, password: 'nena' } })).toBe(
      false,
    );
    expect(
      ok('setup.createStore', { ...good, owner: { ...good.owner, password: 'nenanenanena' } }),
    ).toBe(true);
    expect(
      ok('setup.createStore', {
        ...good,
        owner: { ...good.owner, username: 'nenanena', password: 'nenanena' },
      }),
    ).toBe(false);
  });

  it('user.create ties the secret kind to the role (FR-021)', () => {
    const base = { displayName: 'Ben', username: 'ben01' };
    expect(ok('user.create', { ...base, role: 'cashier', secret: '1234' })).toBe(true);
    expect(ok('user.create', { ...base, role: 'cashier', secret: '123' })).toBe(false);
    expect(ok('user.create', { ...base, role: 'cashier', secret: '1234567' })).toBe(false);
    expect(ok('user.create', { ...base, role: 'cashier', secret: 'abcd' })).toBe(false);
    expect(ok('user.create', { ...base, role: 'manager', secret: '1234' })).toBe(false);
    expect(ok('user.create', { ...base, role: 'manager', secret: 'manager-pass' })).toBe(true);
    expect(ok('user.create', { ...base, role: 'admin', secret: 'manager-pass' })).toBe(false);
  });

  it('settings.update bounds idle lock to 1–30 minutes and branch code to 5 digits', () => {
    expect(ok('settings.update', { idleLockMinutes: 1 })).toBe(true);
    expect(ok('settings.update', { idleLockMinutes: 31 })).toBe(false);
    expect(ok('settings.update', { idleLockMinutes: 2.5 })).toBe(false);
    expect(
      ok('settings.update', { business: { name: 'A', address: 'B', branchCode: '00001' } }),
    ).toBe(true);
    expect(
      ok('settings.update', { business: { name: 'A', address: 'B', branchCode: '001' } }),
    ).toBe(false);
  });

  it('override.request needs a reason of at least 3 characters (FR-026)', () => {
    const base = {
      operation: 'settings.update',
      target: 'setting:idle_lock_minutes',
      requestHash: 'a'.repeat(64),
      approver: { userId: newUuidV7(), secret: 'manager-pass' },
    };
    expect(ok('override.request', { ...base, reason: 'ok' })).toBe(false);
    expect(ok('override.request', { ...base, reason: 'customer complaint' })).toBe(true);
  });

  it('rejects unknown payload fields', () => {
    expect(ok('auth.lock', { anything: 1 })).toBe(false);
    expect(ok('app.status', {})).toBe(true);
  });
});

describe('UUIDv7 after a clock correction (review fix)', () => {
  const msOf = (id: string) => parseInt(id.replace(/-/g, '').slice(0, 12), 16);

  it('stays ordered for small backward steps', () => {
    const t = Date.parse('2026-12-10T01:00:00.000Z');
    const a = newUuidV7(t);
    const b = newUuidV7(t - 1000);
    expect(b > a).toBe(true);
  });

  it('follows the clock again after a large backward correction', () => {
    const now = Date.parse('2026-12-10T01:00:00.000Z');
    newUuidV7(Date.parse('2027-06-01T00:00:00.000Z')); // clock set a year ahead by mistake
    const after = newUuidV7(now); // clock corrected
    expect(Math.abs(msOf(after) - now)).toBeLessThan(1000);
  });
});

describe('secret fields are declared (never hashed, logged or stored)', () => {
  // By name (any casing of these words) or by schema: the shared secret primitives.
  const SECRET_NAME = /(password|secret|passphrase|pin|recoverycode|^current$|^next$)/i;
  const SECRET_SCHEMAS = new Set<unknown>([secret, password, pin]);

  interface Def {
    type?: string;
    shape?: Record<string, unknown>;
    options?: unknown[];
    element?: unknown;
    valueType?: unknown;
    innerType?: unknown;
    in?: unknown;
    out?: unknown;
  }
  const defOf = (s: unknown) => (s as { _zod?: { def?: Def } })._zod?.def ?? {};

  /** Every path to a secret-looking field; `[]` marks an array element, `{}` a record value. */
  function secretPaths(schema: unknown, at: string[] = []): string[][] {
    const def = defOf(schema);
    const shape = (schema as { shape?: Record<string, unknown> }).shape ?? def.shape;
    if (def.type === 'object' && shape) {
      return Object.entries(shape).flatMap(([k, v]) =>
        SECRET_NAME.test(k) || SECRET_SCHEMAS.has(v) ? [[...at, k]] : secretPaths(v, [...at, k]),
      );
    }
    if (def.type === 'union') return (def.options ?? []).flatMap((o) => secretPaths(o, at));
    if (def.type === 'array') return secretPaths(def.element, [...at, '[]']);
    if (def.type === 'record') return secretPaths(def.valueType, [...at, '{}']);
    if (def.type === 'pipe') return [...secretPaths(def.in, at), ...secretPaths(def.out, at)];
    if (def.innerType) return secretPaths(def.innerType, at);
    return [];
  }

  it('the detector finds secrets by name or schema inside unions, arrays and records', () => {
    const probe = z.strictObject({
      a: z.union([
        z.strictObject({ backupPassphrase: z.string() }),
        z.strictObject({ b: z.string() }),
      ]),
      list: z.array(z.strictObject({ approverPin: z.string() })).optional(),
      map: z.record(z.string(), z.strictObject({ token: secret })),
      plain: z.string(),
    });
    expect(
      secretPaths(probe)
        .map((p) => p.join('.'))
        .sort(),
    ).toEqual(['a.backupPassphrase', 'list.[].approverPin', 'map.{}.token']);
  });

  it('lists every secret-looking payload field in SECRET_PATHS', () => {
    for (const type of COMMAND_TYPES) {
      const found = secretPaths(COMMANDS[type].payload)
        .map((p) => p.join('.'))
        .sort();
      const declared = (SECRET_PATHS[type] ?? []).map((p) => p.join('.')).sort();
      expect([type, declared]).toEqual([type, found]);
    }
  });
});

describe('S2 stored results carry no personal data (T009, FR-042)', () => {
  it('the sale.complete result has no ID number or customer name', () => {
    const keys = Object.keys((COMMANDS['sale.complete'].result as z.ZodObject).shape);
    expect(keys.sort()).toEqual(['change', 'net', 'printJobId', 'saleId', 'saleNo']);
    expect(keys).not.toContain('idNumber');
    expect(keys).not.toContain('name');
    expect(keys).not.toContain('scpwd');
  });
});

// S1/T073 review a11y-1 (FR-061): rules the window uses for field errors speak plain English.
describe('field rules shown to people have plain messages', () => {
  const rules = { username, displayName, password, pin };
  const bad = ['', ' ', 'x'.repeat(200), '😀'.repeat(70)];
  for (const [name, rule] of Object.entries(rules)) {
    it(name, () => {
      for (const value of bad) {
        const r = rule.safeParse(value);
        if (r.success) continue;
        for (const issue of r.error.issues)
          expect(issue.message, `${name} for ${JSON.stringify(value).slice(0, 20)}`).not.toMatch(
            /^(Too small|Too big|Invalid|Expected)|expected/,
          );
      }
    });
  }
});
