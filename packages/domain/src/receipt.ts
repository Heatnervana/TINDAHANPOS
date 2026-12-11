// Receipt text (spec S2 FR-033, FR-035, AC-404–AC-406; research R-204, R-213). Rendered only from the
// saved sale, in plain text of 32 or 48 columns. The peso sign is printed as "P" (raw printers; the ₱
// glyph needs device tests, SPK-08). No line is wider than the paper.
import { formatAmount, formatPesoRaw, formatQuantity, type Centavos } from './money.ts';
import { RECEIPT_DISCLAIMER } from './receipt-wording.ts';
import { manilaBusinessTime } from './time.ts';

export interface ReceiptSale {
  saleNo: number;
  completedUtc: string;
  header: {
    businessName: string;
    tradeName: string | null;
    address: string;
    registerName: string;
    cashierName: string;
    kind: 'real' | 'training';
  };
  taxStatus: 'non_vat' | 'vat';
  lines: Array<{
    name: string;
    unit: 'piece' | 'pack' | 'kg';
    qtyMilli: number;
    unitPrice: Centavos;
    gross: Centavos;
  }>;
  gross: Centavos;
  vatRemoved: Centavos;
  discount: Centavos;
  net: Centavos;
  ewallets: Array<{ kind: 'gcash' | 'maya'; amount: Centavos; reference: string }>;
  cashReceived: Centavos;
  change: Centavos;
  vatIncluded: Centavos;
  vatExemptSales: Centavos;
  scpwd: { kind: 'senior' | 'pwd'; idNumber: string; name: string } | null;
}

export type ReceiptCopy = { kind: 'original' } | { kind: 'reprint'; atUtc: string };

const UNIT = { piece: 'pc', pack: 'pack', kg: 'kg' } as const;
const EWALLET = { gcash: 'GCash', maya: 'Maya' } as const;

/** Word-wraps text to the width; a word longer than the width is cut. */
export function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    let w = word;
    while (w.length > width) {
      if (line) {
        out.push(line);
        line = '';
      }
      out.push(w.slice(0, width));
      w = w.slice(width);
    }
    if (!line) line = w;
    else if (line.length + 1 + w.length <= width) line += ` ${w}`;
    else {
      out.push(line);
      line = w;
    }
  }
  if (line) out.push(line);
  return out;
}

const center = (text: string, width: number) =>
  wrap(text, width).map((l) => `${' '.repeat(Math.floor((width - l.length) / 2))}${l}`);

/** A label on the left and an amount on the right; the label wraps when both do not fit. */
function row(label: string, value: string, width: number): string[] {
  if (label.length + 1 + value.length <= width)
    return [`${label}${' '.repeat(width - label.length - value.length)}${value}`];
  const labels = wrap(label, width);
  const last = labels.at(-1)!;
  if (last.length + 1 + value.length <= width)
    return [...labels.slice(0, -1), ...row(last, value, width)];
  return [...labels, value.padStart(width)];
}

const when = (utc: string) => manilaBusinessTime(Date.parse(utc)).slice(0, 16).replace('T', ' ');

export function renderReceipt(sale: ReceiptSale, width: 32 | 48, copy: ReceiptCopy): string[] {
  const out: string[] = [];
  const rule = '-'.repeat(width);
  const training = sale.header.kind === 'training';
  const amount = (c: Centavos) => formatAmount(c);
  if (training) out.push(...center('*** TRAINING ***', width));
  out.push(...center(sale.header.businessName, width));
  if (sale.header.tradeName) out.push(...center(sale.header.tradeName, width));
  out.push(...center(sale.header.address, width));
  out.push(rule);
  out.push(...row(`Sale ${String(sale.saleNo).padStart(6, '0')}`, when(sale.completedUtc), width));
  out.push(...wrap(`Register: ${sale.header.registerName}`, width));
  out.push(...wrap(`Cashier: ${sale.header.cashierName}`, width));
  if (copy.kind === 'reprint') out.push(...center(`REPRINT ${when(copy.atUtc)}`, width));
  out.push(rule);
  for (const l of sale.lines) {
    out.push(...wrap(l.name, width));
    const qty = formatQuantity(l.qtyMilli, l.unit === 'kg');
    out.push(...row(`  ${qty} ${UNIT[l.unit]} x ${amount(l.unitPrice)}`, amount(l.gross), width));
  }
  out.push(rule);
  if (sale.vatRemoved !== 0 || sale.discount !== 0) {
    out.push(...row('Gross', amount(sale.gross), width));
    if (sale.vatRemoved !== 0)
      out.push(...row('VAT removed', `-${amount(sale.vatRemoved)}`, width));
    if (sale.discount !== 0) {
      const label =
        sale.scpwd?.kind === 'pwd'
          ? 'PWD discount'
          : sale.scpwd
            ? 'Senior citizen discount'
            : 'Discount';
      out.push(...row(label, `-${amount(sale.discount)}`, width));
    }
  }
  out.push(...row('TOTAL', formatPesoRaw(sale.net), width));
  for (const e of sale.ewallets)
    out.push(...row(`${EWALLET[e.kind]} ${e.reference}`, amount(e.amount), width));
  if (sale.cashReceived > 0 || sale.ewallets.length === 0) {
    out.push(...row('Cash received', amount(sale.cashReceived), width));
    out.push(...row('Cash applied', amount(sale.cashReceived - sale.change), width));
    out.push(...row('Change', amount(sale.change), width));
  }
  if (sale.taxStatus === 'vat') {
    out.push(rule);
    out.push(...row('VAT included (unvalidated)', amount(sale.vatIncluded), width));
    out.push(...row('VAT-exempt sales (unvalidated)', amount(sale.vatExemptSales), width));
  }
  if (sale.scpwd) {
    out.push(rule);
    out.push(sale.scpwd.kind === 'pwd' ? 'PWD discount' : 'Senior citizen discount');
    out.push(...wrap(`ID no.: ${sale.scpwd.idNumber}`, width));
    out.push(...wrap(`Name: ${sale.scpwd.name}`, width));
    out.push('');
    out.push(`Signature: ${'_'.repeat(width - 11)}`);
  }
  out.push(rule);
  out.push(...center(RECEIPT_DISCLAIMER, width));
  if (training) out.push(...center('*** TRAINING ***', width));
  return out;
}
