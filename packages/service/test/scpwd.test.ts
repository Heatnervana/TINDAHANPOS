// S2/T035: the senior citizen / PWD discount through sale.complete (spec US5 AC-501–AC-509, AC-312,
// FR-040–FR-043). The rules are settings and unvalidated (OD-201); these tests pin what the settings
// produce, not the law.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scanBundle } from '../../../tools/scan-bundle.ts';
import { tempDir } from './helpers.ts';
import { salesStore, type SalesStore } from './catalog-fixture.ts';

const ID = 'SC-778899';
const NAME = 'Test Senior Juana';

function store(vat: boolean) {
  const s = salesStore();
  s.addCatalog();
  if (vat) s.ok(s.as('owner').w('sales.updateSettings', { taxStatus: 'vat' }));
  const { shiftId } = s.ok<{ shiftId: string }>(s.as('cashier').w('shift.open', { float: 0 }));
  return { s, shiftId };
}

const soap = (s: SalesStore, qty = 1) => ({
  productId: s.products.soap,
  unit: 'piece',
  qtyMilli: qty * 1000,
  unitPrice: 11200,
});
const cigPieces = (s: SalesStore, qty: number) => ({
  productId: s.products.cigarettes,
  unit: 'piece',
  qtyMilli: qty * 1000,
  unitPrice: 1000,
});
const discount = { kind: 'senior', idNumber: ID, name: NAME };

function complete(s: SalesStore, shiftId: string, lines: unknown[], net: number, extra = {}) {
  return s.as('cashier').w('sale.complete', {
    shiftId,
    lines,
    payments: [{ kind: 'cash', received: net }],
    discount,
    confirmed: { net, change: 0 },
    ...extra,
  });
}

type Sale = {
  gross: number;
  vatRemoved: number;
  discount: number;
  net: number;
  vatIncluded: number;
  vatExemptSales: number;
  lines: Array<{ gross: number; vatRemoved: number; discount: number; net: number }>;
  scpwd: { kind: string; idNumber: string; name: string } | null;
};

describe('senior/PWD discount in sale.complete', () => {
  it('requires the ID number, the name and the type (AC-501)', () => {
    const { s, shiftId } = store(false);
    for (const bad of [
      { kind: 'senior', idNumber: 'abc', name: NAME },
      { kind: 'senior', idNumber: ID, name: '' },
      { kind: 'other', idNumber: ID, name: NAME },
    ])
      expect(complete(s, shiftId, [soap(s)], 8960, { discount: bad })).toMatchObject({
        error: { code: 'VALIDATION' },
      });
    expect(s.count('sale')).toBe(0);
  });

  it('non-VAT store: 20% of the line gross; ineligible lines unchanged (AC-502, AC-504)', () => {
    const { s, shiftId } = store(false);
    // Soap ₱112.00 eligible → discount ₱22.40; 5 cigarette pieces ₱50.00 not eligible.
    const r = s.ok<{ saleId: string }>(complete(s, shiftId, [soap(s), cigPieces(s, 5)], 13960));
    const sale = s.ok<Sale>(s.as('cashier').r('sale.get', { saleId: r.saleId }));
    expect(sale.lines.map((l) => [l.gross, l.vatRemoved, l.discount, l.net])).toEqual([
      [11200, 0, 2240, 8960],
      [5000, 0, 0, 5000],
    ]);
    expect([sale.vatIncluded, sale.vatExemptSales]).toEqual([0, 0]);
    expect(sale.scpwd).toEqual({ kind: 'senior', idNumber: ID, name: NAME });
  });

  it('VAT store with VAT removal: AC-503 and AC-509 figures, saved with the settings used', () => {
    const { s, shiftId } = store(true);
    // AC-509 shape: soap ₱112.00 eligible + ₱50.00 taxable not eligible.
    const r = s.ok<{ saleId: string }>(complete(s, shiftId, [soap(s), cigPieces(s, 5)], 13000));
    const sale = s.ok<Sale>(s.as('cashier').r('sale.get', { saleId: r.saleId }));
    expect(sale.lines[0]).toMatchObject({
      gross: 11200,
      vatRemoved: 1200,
      discount: 2000,
      net: 8000,
    });
    expect(sale).toMatchObject({
      gross: 16200,
      vatRemoved: 1200,
      discount: 2000,
      net: 13000,
      // VAT(₱50.00) at 12% = ₱5.36; the discounted line is VAT-exempt (FR-043).
      vatIncluded: 536,
      vatExemptSales: 8000,
    });
    const settings = s.fx.db
      .prepare('SELECT settings_json FROM sale WHERE sale_id = ?')
      .get(r.saleId) as {
      settings_json: string;
    };
    expect(JSON.parse(settings.settings_json)).toEqual({
      taxStatus: 'vat',
      vatRate: 1200,
      scpwdRate: 2000,
      scpwdVatRemoval: true,
    });
  });

  it('a rate change is audited, later sales use it, past sales keep theirs; a stale total is refused (AC-505, AC-312)', () => {
    const { s, shiftId } = store(false);
    const first = s.ok<{ saleId: string }>(complete(s, shiftId, [soap(s)], 8960));
    s.ok(s.as('owner').w('sales.updateSettings', { scpwdRate: 1000 }));
    expect(s.fx.lastAudit()).toMatchObject({ event: 'settings.changed', target: 'sales' });
    // The till still shows the old total: refused, nothing saved.
    expect(complete(s, shiftId, [soap(s)], 8960)).toMatchObject({
      error: { code: 'TOTAL_CHANGED', details: { net: 10080 } },
    });
    expect(s.count('sale')).toBe(1);
    s.ok(complete(s, shiftId, [soap(s)], 10080));
    expect(s.ok<Sale>(s.as('cashier').r('sale.get', { saleId: first.saleId })).discount).toBe(2240);
  });

  it('keeps the ID number and name out of the audit, the stored result and the support bundle (FR-042)', () => {
    const { s, shiftId } = store(true);
    const r = s.ok<{ saleId: string }>(complete(s, shiftId, [soap(s)], 8000));
    const audit = JSON.stringify(s.fx.audit());
    expect(audit).not.toContain(ID);
    expect(audit).not.toContain(NAME);
    const completed = s.fx.audit().find((a) => a.event === 'sale.completed')!;
    expect(JSON.parse(completed.detail_json)).toMatchObject({ scpwd: 'senior' });
    const stored = JSON.stringify(s.fx.db.prepare('SELECT * FROM operation_result').all());
    expect(stored).not.toContain(ID);
    expect(stored).not.toContain(NAME);
    // The person is kept only on the sale's discount record.
    expect(s.fx.db.prepare('SELECT id_number, customer_name FROM sale_discount').get()).toEqual({
      id_number: ID,
      customer_name: NAME,
    });
    const dir = tempDir();
    const bundle = s.ok<{ path: string }>(
      s.as('owner').w('diag.exportBundle', { destinationDir: dir }),
    );
    const text = readFileSync(bundle.path, 'utf8');
    expect(scanBundle(text, [ID, NAME])).toEqual([]);
    expect(r.saleId).toBeTruthy();
  });
});
