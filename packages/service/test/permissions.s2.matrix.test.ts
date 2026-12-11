// S2/T010: the S2 permission matrix (spec "Permission matrix (S2 operations)"), cell by cell, through
// the trusted service. The rows are read from the spec, so a change to the matrix changes this test.
// A ✗ must be refused and audited as permission.denied; a ✓ must succeed.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { salesStore, type SalesStore } from './catalog-fixture.ts';
import type { Response } from './store-fixture.ts';

type Role = 'owner' | 'manager' | 'cashier';
const ROLES: Role[] = ['owner', 'manager', 'cashier'];
/** Someone else, for the rows about another person's shift or sale. */
const OTHER: Record<Role, 'cashier' | 'cashier2'> = {
  owner: 'cashier',
  manager: 'cashier',
  cashier: 'cashier2',
};

function readMatrix() {
  const spec = readFileSync(
    path.resolve(import.meta.dirname, '../../../specs/002-first-sale/spec.md'),
    'utf8',
  );
  const from = spec.indexOf('### Permission matrix (S2 operations)');
  const section = spec.slice(from, spec.indexOf('\n### ', from + 10));
  return section
    .split('\n')
    .filter((l) => l.startsWith('| ') && !l.startsWith('| Operation') && !l.startsWith('|---'))
    .map((l) => {
      const [label = '', owner = '', manager = '', cashier = ''] = l
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim());
      return { label, cells: { owner, manager, cashier } as Record<Role, string> };
    });
}

const open = (s: SalesStore, who: Role | 'cashier2') =>
  s.ok<{ shiftId: string }>(s.as(who).w('shift.open', { float: 0 })).shiftId;
const sell = (s: SalesStore, who: Role | 'cashier2', shiftId: string, extra = {}) =>
  s.as(who).w('sale.complete', {
    shiftId,
    lines: [{ productId: s.products.noodles, unit: 'piece', qtyMilli: 1000, unitPrice: 1500 }],
    payments: [{ kind: 'cash', received: 1500 }],
    confirmed: { net: 1500, change: 0 },
    ...extra,
  });

type Probe = (s: SalesStore, role: Role) => Response[];

const PROBES: Record<string, Probe | { notInS2: true }> = {
  'Add / edit / turn off products, set opening stock': (s, role) => [
    s.as(role).w('product.create', {
      name: 'Matrix Candy',
      sellType: 'piece',
      price: 100,
      taxClass: 'taxable',
      scpwdEligible: true,
      barcodes: [],
      openingStockMilli: 5000,
    }),
    s.as(role).w('product.update', { productId: s.products.soap, active: false }),
  ],
  'Look up products and stock at the till': (s, role) => [
    s.as(role).r('product.lookup', { query: 'noodles' }),
  ],
  'Open a shift (in own name)': (s, role) => [s.as(role).w('shift.open', { float: 1000 })],
  'Close own shift': (s, role) => [
    s.as(role).w('shift.close', { shiftId: open(s, role), counted: 0 }),
  ],
  "Close another person's shift": (s, role) => [
    s.as(role).w('shift.close', { shiftId: open(s, OTHER[role]), counted: 0 }),
  ],
  "Sell (cart, cash, e-wallet) in the register's open shift that you opened": (s, role) => [
    sell(s, role, open(s, role)),
  ],
  "Sell in another person's open shift": (s, role) => [sell(s, role, open(s, OTHER[role]))],
  'Apply senior/PWD discount (rule-based, not discretionary)': (s, role) => [
    s.as(role).w('sale.complete', {
      shiftId: open(s, role),
      lines: [{ productId: s.products.noodles, unit: 'piece', qtyMilli: 1000, unitPrice: 1500 }],
      payments: [{ kind: 'cash', received: 1200 }],
      discount: { kind: 'pwd', idNumber: 'PWD-1234', name: 'Test Person' },
      confirmed: { net: 1200, change: 0 },
    }),
  ],
  "Print / retry printing / reprint own sales' receipts": (s, role) => {
    const sale = s.ok<{ saleId: string }>(sell(s, role, open(s, role)));
    return [
      s.as(role).r('print.jobs', { saleId: sale.saleId }),
      s.as(role).r('receipt.preview', { saleId: sale.saleId, copy: 'original' }),
      s.as(role).w('receipt.reprint', { saleId: sale.saleId }),
    ];
  },
  "Reprint any sale's receipt": (s, role) => {
    const sale = s.ok<{ saleId: string }>(sell(s, OTHER[role], open(s, OTHER[role])));
    return [s.as(role).w('receipt.reprint', { saleId: sale.saleId })];
  },
  'View the day summary': (s, role) => [
    s.as(role).r('day.summary', { businessDate: '2026-12-10' }),
  ],
  'Change store tax, discount and receipt settings': (s, role) => [
    s.as(role).w('sales.updateSettings', { scpwdRate: 1500 }),
  ],
  'Choose the printer and paper width': (s, role) => [
    s.as(role).w('sales.updateSettings', { paperWidth: 32 }),
  ],
  'Price override, discretionary discount, void, refund': { notInS2: true },
};

const rows = readMatrix();

describe('S2 permission matrix (T010)', () => {
  it('has a probe for every row of the spec matrix', () => {
    expect(rows.map((r) => r.label).sort()).toEqual(Object.keys(PROBES).sort());
  });

  for (const row of rows) {
    const probe = PROBES[row.label];
    if (!probe || 'notInS2' in probe) continue;
    for (const role of ROLES) {
      const allowed = row.cells[role] === '✓';
      it(`${row.label}: ${role} ${allowed ? 'may' : 'may not'}`, () => {
        const s = salesStore();
        s.addCatalog();
        const out = probe(s, role);
        if (allowed) {
          for (const r of out) expect(r, JSON.stringify(r)).toMatchObject({ status: 'ok' });
        } else {
          const last = out.at(-1)!;
          expect(['PERMISSION_DENIED', 'SHIFT_NOT_YOURS']).toContain(
            (last as { error?: { code: string } }).error?.code,
          );
          expect(s.fx.lastAudit()).toMatchObject({ event: 'permission.denied', result: 'denied' });
        }
      });
    }
  }
});
