// S2 First Sale command schemas (specs/002-first-sale/contracts/commands.md, task S2/T009). Money is
// integer centavos, quantities integer milli-units, rates integer hundredths of a percent.
import { z } from 'zod';
import { UUIDV7_RE } from './ids.ts';

const id = z.string().regex(UUIDV7_RE, 'Expected a UUIDv7');
const empty = z.strictObject({});
const done = z.strictObject({});
const int = () => z.number().int();

export const price = int().min(1, 'At least ₱0.01').max(100_000_000, 'At most ₱1,000,000.00');
export const productName = z.string().trim().min(1).max(60);
export const barcodeCode = z
  .string()
  .trim()
  .regex(/^[0-9A-Za-z]{4,32}$/, '4–32 letters or digits');
export const sellType = z.enum(['piece', 'pack', 'weighed']);
export const taxClass = z.enum(['taxable', 'exempt']);
export const lineUnit = z.enum(['piece', 'pack', 'kg']);
export const qtyMilli = int().min(1).max(100_000_000);
export const businessDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
export const ewalletKind = z.enum(['gcash', 'maya']);
export const ewalletReference = z
  .string()
  .trim()
  .regex(/^[0-9A-Za-z]{6,30}$/, '6–30 letters or digits');
export const printState = z.enum(['pending', 'printing', 'printed', 'failed', 'unknown']);
export const discountKind = z.enum(['senior', 'pwd']);

const barcodeList = z
  .array(barcodeCode)
  .max(10)
  .refine((b) => new Set(b).size === b.length, 'A barcode is listed twice');
const openingStock = int().min(1).max(1_000_000_000);

const productCreate = z
  .strictObject({
    name: productName,
    sellType,
    price,
    piecesPerPack: int().min(2).max(1000).optional(),
    piecePrice: price.optional(),
    taxClass,
    scpwdEligible: z.boolean(),
    barcodes: barcodeList,
    openingStockMilli: openingStock.optional(),
  })
  .superRefine((p, ctx) => {
    const pack = p.sellType === 'pack';
    if (pack !== (p.piecesPerPack !== undefined))
      ctx.addIssue({
        code: 'custom',
        path: ['piecesPerPack'],
        message: 'Pieces per pack is for packs only',
      });
    if (pack !== (p.piecePrice !== undefined))
      ctx.addIssue({
        code: 'custom',
        path: ['piecePrice'],
        message: 'A piece price is for packs only',
      });
  });

const productUpdate = z
  .strictObject({
    productId: id,
    name: productName.optional(),
    price: price.optional(),
    piecePrice: price.optional(),
    taxClass: taxClass.optional(),
    scpwdEligible: z.boolean().optional(),
    active: z.boolean().optional(),
    addBarcodes: barcodeList.optional(),
    removeBarcodes: z.array(barcodeCode).max(10).optional(),
    openingStockMilli: openingStock.optional(),
  })
  .refine((p) => Object.keys(p).length > 1, 'Nothing to change');

const cartLine = z.strictObject({ productId: id, unit: lineUnit, qtyMilli, unitPrice: price });

const payment = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('cash'), received: int().min(0).max(100_000_000) }),
  z.strictObject({
    kind: ewalletKind,
    amount: int().min(1).max(1_000_000_000),
    reference: ewalletReference,
  }),
]);

export const salesPayloads = {
  'product.create': productCreate,
  'product.update': productUpdate,
  'product.list': z.strictObject({
    query: z.string().trim().max(60).optional(),
    includeInactive: z.boolean().optional(),
  }),
  'product.lookup': z.union([
    z.strictObject({ barcode: barcodeCode }),
    z.strictObject({ query: z.string().trim().min(2).max(60) }),
  ]),
  'shift.current': empty,
  'shift.open': z.strictObject({ float: int().min(0).max(100_000_000) }),
  'shift.close': z.strictObject({ shiftId: id, counted: int().min(0).max(1_000_000_000) }),
  'sale.complete': z.strictObject({
    shiftId: id,
    lines: z.array(cartLine).min(1).max(500),
    discount: z
      .strictObject({
        kind: discountKind,
        idNumber: z.string().trim().min(4).max(30),
        name: z.string().trim().min(1).max(80),
      })
      .optional(),
    payments: z.array(payment).max(10),
    confirmed: z.strictObject({ net: int().min(0), change: int().min(0) }),
  }),
  'sale.pendingResult': empty,
  'sale.ackResult': z.strictObject({ saleId: id }),
  'sale.get': z.strictObject({ saleId: id }),
  'sale.list': z.strictObject({ businessDate, page: int().min(1).max(10_000).optional() }),
  'receipt.preview': z.strictObject({ saleId: id, copy: z.enum(['original', 'reprint']) }),
  'print.retry': z.strictObject({ jobId: id }),
  'receipt.reprint': z.strictObject({ saleId: id }),
  'print.jobs': z.strictObject({ saleId: id.optional() }),
  'day.summary': z.strictObject({ businessDate }),
  'sales.getSettings': empty,
  'sales.updateSettings': z
    .strictObject({
      taxStatus: z.enum(['non_vat', 'vat']).optional(),
      vatRate: int().min(1).max(5000).optional(),
      scpwdRate: int().min(0).max(10000).optional(),
      scpwdVatRemoval: z.boolean().optional(),
      printerKind: z.enum(['preview', 'windows']).optional(),
      printerName: z.string().trim().min(1).max(200).nullable().optional(),
      paperWidth: z.union([z.literal(32), z.literal(48)]).optional(),
    })
    .refine((p) => Object.keys(p).length > 0, 'Nothing to change'),
};

export const productView = z.strictObject({
  productId: id,
  name: z.string(),
  sellType,
  price: int(),
  piecesPerPack: int().nullable(),
  piecePrice: int().nullable(),
  taxClass,
  scpwdEligible: z.boolean(),
  active: z.boolean(),
  barcodes: z.array(z.string()),
  /** Milli-units of the base unit (piece or kg). */
  stockMilli: int(),
});

export const saleView = z.strictObject({
  saleId: id,
  saleNo: int(),
  completedUtc: z.string(),
  businessDate,
  userName: z.string(),
  training: z.boolean(),
  lines: z.array(
    z.strictObject({
      name: z.string(),
      unit: lineUnit,
      qtyMilli: int(),
      unitPrice: int(),
      gross: int(),
      vatRemoved: int(),
      discount: int(),
      net: int(),
    }),
  ),
  gross: int(),
  vatRemoved: int(),
  discount: int(),
  net: int(),
  cashReceived: int(),
  change: int(),
  ewallets: z.array(z.strictObject({ kind: ewalletKind, amount: int(), reference: z.string() })),
  vatIncluded: int(),
  vatExemptSales: int(),
  /** Personal data: only in sale.get and sale.pendingResult, never in stored results (FR-042). */
  scpwd: z.strictObject({ kind: discountKind, idNumber: z.string(), name: z.string() }).nullable(),
  printState,
  printJobId: id,
});

const salesSettings = z.strictObject({
  taxStatus: z.enum(['non_vat', 'vat']),
  vatRate: int(),
  scpwdRate: int(),
  scpwdVatRemoval: z.boolean(),
  printerKind: z.enum(['preview', 'windows']),
  printerName: z.string().nullable(),
  paperWidth: z.union([z.literal(32), z.literal(48)]),
});

const printJobView = z.strictObject({
  jobId: id,
  saleId: id,
  saleNo: int(),
  copy: z.enum(['original', 'reprint']),
  state: printState,
  attempts: int(),
  lastError: z.string().nullable(),
});

export const salesResults = {
  'product.create': z.strictObject({ productId: id }),
  'product.update': done,
  'product.list': z.array(productView),
  'product.lookup': z.strictObject({ products: z.array(productView) }),
  'shift.current': z.strictObject({
    shift: z
      .strictObject({
        shiftId: id,
        openedBy: id,
        openedByName: z.string(),
        openedUtc: z.string(),
        businessDate,
        float: int(),
        mine: z.boolean(),
      })
      .nullable(),
  }),
  'shift.open': z.strictObject({ shiftId: id }),
  'shift.close': z.strictObject({
    float: int(),
    netCash: int(),
    expected: int(),
    counted: int(),
    variance: int(),
  }),
  'sale.complete': z.strictObject({
    saleId: id,
    saleNo: int(),
    net: int(),
    change: int(),
    printJobId: id,
  }),
  'sale.pendingResult': z.strictObject({ sale: saleView.nullable() }),
  'sale.ackResult': done,
  'sale.get': saleView,
  'sale.list': z.strictObject({
    sales: z.array(
      z.strictObject({
        saleId: id,
        saleNo: int(),
        completedUtc: z.string(),
        net: int(),
        userName: z.string(),
        printState,
      }),
    ),
    nextPage: int().optional(),
  }),
  'receipt.preview': z.strictObject({ lines: z.array(z.string()) }),
  'print.retry': z.strictObject({ state: printState }),
  'receipt.reprint': z.strictObject({ jobId: id }),
  'print.jobs': z.array(printJobView),
  'day.summary': z.strictObject({
    businessDate,
    training: z.boolean(),
    vatStore: z.boolean(),
    count: int(),
    gross: int(),
    vatRemoved: int(),
    discount: int(),
    net: int(),
    cashReceived: int(),
    change: int(),
    netCash: int(),
    gcash: int(),
    maya: int(),
    vatIncluded: int(),
    vatExemptSales: int(),
    shifts: z.array(
      z.strictObject({
        shiftId: id,
        userName: z.string(),
        openedUtc: z.string(),
        closedUtc: z.string().nullable(),
        float: int(),
        netCash: int(),
        expected: int().nullable(),
        counted: int().nullable(),
        variance: int().nullable(),
        continuesPastMidnight: z.boolean(),
      }),
    ),
  }),
  'sales.getSettings': salesSettings,
  'sales.updateSettings': done,
};

export type SaleView = z.output<typeof saleView>;
export type ProductView = z.output<typeof productView>;
