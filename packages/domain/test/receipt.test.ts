// S2/T027: receipt text (spec FR-033, FR-035, AC-404–AC-406, AC-506, SC-007; research R-213).
import { describe, expect, it } from 'vitest';
import {
  RECEIPT_DISCLAIMER,
  renderReceipt,
  wordingViolations,
  type ReceiptSale,
} from '../src/index.ts';

const BASE: ReceiptSale = {
  saleNo: 123,
  completedUtc: '2026-12-10T01:05:00.000Z', // 09:05 Manila
  header: {
    businessName: 'Tindahan ni Aling Test Store With A Very Long Business Name',
    tradeName: null,
    address: '123 Synthetic Street, Barangay Example, Test City',
    registerName: 'Counter 1',
    cashierName: 'Cris Cashier',
    kind: 'real',
  },
  taxStatus: 'non_vat',
  lines: [
    {
      name: 'Test Pancit Noodles Extra Long Name That Must Wrap',
      unit: 'piece',
      qtyMilli: 3000,
      unitPrice: 1500,
      gross: 4500,
    },
    { name: 'Test Cigarettes 20s', unit: 'pack', qtyMilli: 1000, unitPrice: 18000, gross: 18000 },
    { name: 'Test Rice', unit: 'kg', qtyMilli: 750, unitPrice: 5200, gross: 3900 },
  ],
  gross: 26400,
  vatRemoved: 0,
  discount: 0,
  net: 26400,
  ewallets: [{ kind: 'gcash', amount: 10000, reference: '1234567890' }],
  cashReceived: 20000,
  change: 3600,
  vatIncluded: 0,
  vatExemptSales: 0,
  scpwd: null,
};

const SCPWD: ReceiptSale = {
  ...BASE,
  taxStatus: 'vat',
  lines: [{ name: 'Test Soap', unit: 'piece', qtyMilli: 1000, unitPrice: 11200, gross: 11200 }],
  gross: 11200,
  vatRemoved: 1200,
  discount: 2000,
  net: 8000,
  ewallets: [],
  cashReceived: 10000,
  change: 2000,
  vatIncluded: 0,
  vatExemptSales: 8000,
  scpwd: { kind: 'senior', idNumber: 'SC-55501', name: 'Test Senior Person' },
};

const TRAINING: ReceiptSale = { ...BASE, header: { ...BASE.header, kind: 'training' } };
const REPRINT = { kind: 'reprint', atUtc: '2026-12-10T05:30:00.000Z' } as const;
const ORIGINAL = { kind: 'original' } as const;

const variants = [BASE, SCPWD, TRAINING].flatMap((sale) =>
  ([32, 48] as const).flatMap((width) =>
    [ORIGINAL, REPRINT].map((copy) => ({
      sale,
      width,
      copy,
      lines: renderReceipt(sale, width, copy),
    })),
  ),
);

describe('renderReceipt (FR-033)', () => {
  it('fits the paper and carries the disclaimer, with no denylisted words (AC-405, AC-406, SC-007)', () => {
    expect(variants).toHaveLength(12);
    for (const v of variants) {
      for (const line of v.lines) expect(line.length, line).toBeLessThanOrEqual(v.width);
      const text = v.lines.join('\n');
      expect(text.replace(/\s+/g, ' ')).toContain(RECEIPT_DISCLAIMER);
      expect(wordingViolations(text), text).toEqual([]);
      expect(text).not.toContain('₱'); // raw printers get "P" (SPK-08)
    }
  });

  it('shows the header, sale number, Manila time, lines, payments and change', () => {
    const text = renderReceipt(BASE, 48, ORIGINAL).join('\n');
    for (const part of [
      'Tindahan ni Aling Test Store With A Very Long',
      '123 Synthetic Street',
      'Counter 1',
      'Sale 000123',
      '2026-12-10 09:05',
      'Cashier: Cris Cashier',
      'Test Pancit Noodles Extra Long Name That Must',
      '3 pc x 15.00',
      '45.00',
      '1 pack x 180.00',
      '0.750 kg x 52.00',
      'TOTAL',
      'P264.00',
      'GCash 1234567890',
      '100.00',
      'Cash received',
      'Cash applied',
      '164.00',
      'Change',
      '36.00',
    ])
      expect(text).toContain(part);
    expect(text).not.toMatch(/REPRINT|TRAINING|VAT|Discount|Gross/);
  });

  it('marks a reprint with its time, and training at the top and the bottom', () => {
    const reprint = renderReceipt(BASE, 32, REPRINT);
    expect(reprint.join('\n')).toContain('REPRINT 2026-12-10 13:30');
    const training = renderReceipt(TRAINING, 32, ORIGINAL);
    expect(training[0]).toContain('TRAINING');
    expect(training.at(-1)).toContain('TRAINING');
  });

  it('shows the senior/PWD section, VAT removed, discount and the VAT lines (AC-506, FR-043)', () => {
    const text = renderReceipt(SCPWD, 48, ORIGINAL).join('\n');
    for (const part of [
      'Gross',
      '112.00',
      'VAT removed',
      '-12.00',
      'Senior citizen discount',
      '-20.00',
      'P80.00',
      'VAT included (unvalidated)',
      'VAT-exempt sales (unvalidated)',
      'ID no.: SC-55501',
      'Name: Test Senior Person',
      'Signature: ____',
    ])
      expect(text).toContain(part);
  });
});

describe('wordingViolations (FR-035)', () => {
  it('finds each denylisted claim, whole-word and case-insensitive', () => {
    for (const bad of [
      'Official Receipt',
      'SALES INVOICE',
      'invoice no. 1',
      'VAT Reg TIN 123',
      'VAT Registered TIN',
      'PTU No. 5',
      'MIN: 1234',
      'MIN 99',
      'BIR approved',
      'BIR-accredited',
      'compliant',
      'compliance',
    ])
      expect(wordingViolations(bad), bad).not.toEqual([]);
    for (const ok of [
      RECEIPT_DISCLAIMER,
      'minimum',
      'Birthday',
      'Admin: 2',
      'THIS IS NOT AN\n OFFICIAL RECEIPT OR INVOICE',
    ])
      expect(wordingViolations(ok), ok).toEqual([]);
  });
});
