// S2/T023: sale completion and sale reads (spec US3 FR-020–FR-029; research R-203, R-206;
// data-model.md sale, sale_line, sale_payment, sale_discount, stock_movement, sale_series,
// print_job, till_result). One write command saves the whole sale in the bus's transaction; the
// service recomputes every amount with the domain pricing and refuses anything that differs from
// what the cashier confirmed. The stored result carries no personal data (FR-042).
import { COMMANDS, newUuidV7, type SaleView } from '@tindahanpos/contracts';
import {
  can,
  expectedUnitPrice,
  manilaBusinessDate,
  priceSale,
  settlePayments,
  stockEffect,
  type Clock,
  type PricingProduct,
} from '@tindahanpos/domain';
import type { Db } from '@tindahanpos/store-sqlite';
import { authorize } from '../auth/credentials.ts';
import { defineCommand, type HandlerArgs } from '../bus.ts';
import { Rejection } from '../rejection.ts';
import { readSalesSettings } from './sales-settings.ts';
import { activeRegisterId, openShift } from './shift.ts';

/** The receipt header stored with the sale (FR-028). */
export interface SaleHeader {
  businessName: string;
  tradeName: string | null;
  address: string;
  tin: string | null;
  registerName: string;
  registerNumber: number;
  cashierName: string;
  kind: 'real' | 'training';
}

interface ProductRow {
  product_id: string;
  name: string;
  sell_type: 'piece' | 'pack' | 'weighed';
  price: number;
  pieces_per_pack: number | null;
  piece_price: number | null;
  tax_class: 'taxable' | 'exempt';
  scpwd_eligible: number;
  active: number;
}

interface SaleRow {
  sale_id: string;
  sale_no: number;
  user_id: string;
  completed_utc: string;
  business_date: string;
  gross: number;
  vat_removed: number;
  discount: number;
  net: number;
  cash_received: number;
  change_given: number;
  vat_included: number;
  vat_exempt_sales: number;
  header_json: string;
  settings_json: string;
}

export interface StoredSale extends SaleView {
  header: SaleHeader;
  userId: string;
  settings: {
    taxStatus: 'non_vat' | 'vat';
    vatRate: number;
    scpwdRate: number;
    scpwdVatRemoval: boolean;
  };
}

/** A saved sale as the till, the receipt and the reads see it (rendered only from the saved sale). */
export function loadSale(db: Db, saleId: string): StoredSale | null {
  const s = db.prepare('SELECT * FROM sale WHERE sale_id = ?').get(saleId) as SaleRow | undefined;
  if (!s) return null;
  const header = JSON.parse(s.header_json) as SaleHeader;
  const lines = db
    .prepare(
      `SELECT name, unit, qty_milli, unit_price, gross, vat_removed, discount, net
       FROM sale_line WHERE sale_id = ? ORDER BY line_no`,
    )
    .all(saleId) as Array<{
    name: string;
    unit: 'piece' | 'pack' | 'kg';
    qty_milli: number;
    unit_price: number;
    gross: number;
    vat_removed: number;
    discount: number;
    net: number;
  }>;
  const ewallets = db
    .prepare(
      `SELECT kind, amount, reference FROM sale_payment WHERE sale_id = ? AND kind <> 'cash'
       ORDER BY rowid`,
    )
    .all(saleId) as Array<{ kind: 'gcash' | 'maya'; amount: number; reference: string }>;
  const scpwd = db
    .prepare('SELECT kind, id_number, customer_name FROM sale_discount WHERE sale_id = ?')
    .get(saleId) as
    { kind: 'senior' | 'pwd'; id_number: string; customer_name: string } | undefined;
  const job = db
    .prepare("SELECT job_id, state FROM print_job WHERE sale_id = ? AND copy = 'original'")
    .get(saleId) as { job_id: string; state: SaleView['printState'] };
  return {
    saleId: s.sale_id,
    saleNo: s.sale_no,
    completedUtc: s.completed_utc,
    businessDate: s.business_date,
    userName: header.cashierName,
    userId: s.user_id,
    training: header.kind === 'training',
    lines: lines.map((l) => ({
      name: l.name,
      unit: l.unit,
      qtyMilli: l.qty_milli,
      unitPrice: l.unit_price,
      gross: l.gross,
      vatRemoved: l.vat_removed,
      discount: l.discount,
      net: l.net,
    })),
    gross: s.gross,
    vatRemoved: s.vat_removed,
    discount: s.discount,
    net: s.net,
    cashReceived: s.cash_received,
    change: s.change_given,
    ewallets,
    vatIncluded: s.vat_included,
    vatExemptSales: s.vat_exempt_sales,
    scpwd: scpwd
      ? { kind: scpwd.kind, idNumber: scpwd.id_number, name: scpwd.customer_name }
      : null,
    printState: job.state,
    printJobId: job.job_id,
    header,
    settings: JSON.parse(s.settings_json) as StoredSale['settings'],
  };
}

/** The public view (no header or settings snapshot). */
export function publicView(s: StoredSale): SaleView {
  const view: SaleView & Partial<Pick<StoredSale, 'header' | 'userId' | 'settings'>> = { ...s };
  delete view.header;
  delete view.userId;
  delete view.settings;
  return view;
}

/** Sellers read their own sales; reading another's needs receipt.reprintAny (refused, audited). */
export function assertCanRead(
  args: HandlerArgs<unknown>,
  sale: { userId: string; saleId: string },
) {
  const actor = authorize(args, 'sale.sell');
  if (sale.userId !== actor.userId) authorize(args, 'receipt.reprintAny', `sale:${sale.saleId}`);
  return actor;
}

export interface SaleCommandDeps {
  /** Called after a sale commits, to wake the print queue (US4). */
  onSaleCommitted?: (saleId: string) => void;
}

export function saleCommands(clock: Clock, deps: SaleCommandDeps = {}) {
  return [
    defineCommand({
      type: 'sale.complete',
      kind: 'W',
      payload: COMMANDS['sale.complete'].payload,
      execute: (args) => {
        const p = args.payload;
        const actor = authorize(args, 'sale.sell');
        const db = args.db;

        // The shift: open, the actor's, and the one the till showed (FR-020, FR-023).
        const shift = openShift(db);
        if (!shift) throw new Rejection('NO_OPEN_SHIFT', 'Open a shift first');
        if (shift.opened_by !== actor.userId) {
          args.audit({
            event: 'permission.denied',
            result: 'denied',
            actorUserId: actor.userId,
            target: `shift:${shift.shift_id}`,
            detail: { operation: args.type, reason: 'SHIFT_NOT_YOURS' },
          });
          throw new Rejection('SHIFT_NOT_YOURS', 'This shift belongs to someone else', {
            keepEffects: true,
            details: { name: shift.opened_by_name, openedUtc: shift.opened_utc },
          });
        }
        if (shift.shift_id !== p.shiftId)
          throw new Rejection('SHIFT_CHANGED', 'The shift changed', {
            details: { shiftId: shift.shift_id },
          });

        // The catalog now: products exist, are on, and still have the prices the cashier saw.
        const products = new Map<string, PricingProduct>();
        const inactive: number[] = [];
        const changed: Array<{ index: number; productId: string; unitPrice: number }> = [];
        for (const [index, line] of p.lines.entries()) {
          const row = db
            .prepare(
              `SELECT product_id, name, sell_type, price, pieces_per_pack, piece_price, tax_class,
                 scpwd_eligible, active FROM product WHERE product_id = ?`,
            )
            .get(line.productId) as ProductRow | undefined;
          if (!row)
            throw new Rejection('VALIDATION', 'Unknown product', {
              details: { field: `lines.${index}.productId` },
            });
          const product: PricingProduct = {
            productId: row.product_id,
            name: row.name,
            sellType: row.sell_type,
            price: row.price,
            piecesPerPack: row.pieces_per_pack,
            piecePrice: row.piece_price,
            taxClass: row.tax_class,
            scpwdEligible: row.scpwd_eligible === 1,
          };
          products.set(row.product_id, product);
          if (row.active !== 1) {
            inactive.push(index);
            continue;
          }
          const current = expectedUnitPrice(product, line.unit);
          if (current === null)
            throw new Rejection('VALIDATION', 'This product is not sold in that unit', {
              details: { field: `lines.${index}.unit` },
            });
          if (current !== line.unitPrice)
            changed.push({ index, productId: row.product_id, unitPrice: current });
        }
        if (inactive.length > 0)
          throw new Rejection('PRODUCT_INACTIVE', 'A product was turned off', {
            details: { lines: inactive },
          });
        if (changed.length > 0)
          throw new Rejection('PRICE_CHANGED', 'A price changed', { details: { lines: changed } });

        // Amounts (domain pricing), then payments, against what the cashier confirmed.
        const settings = readSalesSettings(db);
        const pricing = {
          taxStatus: settings.taxStatus,
          vatRate: settings.vatRate,
          scpwdRate: settings.scpwdRate,
          scpwdVatRemoval: settings.scpwdVatRemoval,
        };
        const priced = priceSale(p.lines, products, pricing, p.discount !== undefined);
        if (!priced.ok)
          throw new Rejection('VALIDATION', priced.why, { details: { field: priced.field } });
        const sale = priced.sale;
        if (sale.net !== p.confirmed.net)
          throw new Rejection('TOTAL_CHANGED', 'The total changed', { details: { net: sale.net } });
        const settled = settlePayments(sale.net, p.payments);
        if (!settled.ok)
          throw new Rejection(settled.code, settled.why, { details: { field: settled.field } });
        const pay = settled.settlement;
        if (pay.change !== p.confirmed.change)
          throw new Rejection('TOTAL_CHANGED', 'The change differs', {
            details: { net: sale.net, change: pay.change },
          });

        // Everything below is one transaction (the bus's): number, rows, stock, job, marker, audit.
        const now = clock.nowMs();
        const nowIso = new Date(now).toISOString();
        const registerId = activeRegisterId(db);
        const { sale_no: saleNo } = db
          .prepare(
            'UPDATE sale_series SET next_no = next_no + 1 WHERE register_id = ? RETURNING next_no - 1 AS sale_no',
          )
          .get(registerId) as { sale_no: number };
        const meta = db
          .prepare('SELECT business_name, trade_name, address, tin, kind FROM store_meta')
          .get() as {
          business_name: string;
          trade_name: string | null;
          address: string;
          tin: string | null;
          kind: 'real' | 'training';
        };
        const register = db
          .prepare('SELECT name, number FROM register WHERE register_id = ?')
          .get(registerId) as { name: string; number: number };
        const cashier = db
          .prepare('SELECT display_name FROM app_user WHERE user_id = ?')
          .get(actor.userId) as { display_name: string };
        const header: SaleHeader = {
          businessName: meta.business_name,
          tradeName: meta.trade_name,
          address: meta.address,
          tin: meta.tin,
          registerName: register.name,
          registerNumber: register.number,
          cashierName: cashier.display_name,
          kind: meta.kind,
        };
        const saleId = newUuidV7(now);
        db.prepare(
          `INSERT INTO sale (sale_id, sale_no, register_id, shift_id, user_id, completed_utc,
             business_date, currency, gross, vat_removed, discount, net, cash_received, change_given,
             ewallet_total, vat_included, vat_exempt_sales, settings_json, header_json, op_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'PHP', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          saleId,
          saleNo,
          registerId,
          shift.shift_id,
          actor.userId,
          nowIso,
          manilaBusinessDate(now),
          sale.gross,
          sale.vatRemoved,
          sale.discount,
          sale.net,
          pay.cashReceived,
          pay.change,
          pay.ewalletTotal,
          sale.vatIncluded,
          sale.vatExemptSales,
          JSON.stringify(pricing),
          JSON.stringify(header),
          args.opId ?? newUuidV7(now),
        );
        const insertLine = db.prepare(
          `INSERT INTO sale_line (sale_line_id, sale_id, line_no, product_id, name, unit, qty_milli,
             unit_price, gross, vat_removed, discount, net, tax_class, scpwd_applied)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        const insertMove = db.prepare(
          `INSERT INTO stock_movement (movement_id, product_id, kind, qty_milli, sale_line_id, at_utc)
           VALUES (?, ?, 'sale', ?, ?, ?)`,
        );
        for (const [i, l] of sale.lines.entries()) {
          const lineId = newUuidV7(now);
          insertLine.run(
            lineId,
            saleId,
            i + 1,
            l.productId,
            l.name,
            l.unit,
            l.qtyMilli,
            l.unitPrice,
            l.gross,
            l.vatRemoved,
            l.discount,
            l.net,
            l.taxClass,
            l.scpwdApplied ? 1 : 0,
          );
          const product = products.get(l.productId)!;
          insertMove.run(
            newUuidV7(now),
            l.productId,
            -stockEffect(product, l.unit, l.qtyMilli),
            lineId,
            nowIso,
          );
        }
        const insertPay = db.prepare(
          `INSERT INTO sale_payment (payment_id, sale_id, kind, amount, change_given, reference)
           VALUES (?, ?, ?, ?, ?, ?)`,
        );
        for (const payment of p.payments) {
          if (payment.kind === 'cash')
            insertPay.run(newUuidV7(now), saleId, 'cash', pay.cashReceived, pay.change, null);
          else
            insertPay.run(
              newUuidV7(now),
              saleId,
              payment.kind,
              payment.amount,
              0,
              payment.reference,
            );
        }
        if (p.discount)
          db.prepare(
            'INSERT INTO sale_discount (sale_id, kind, id_number, customer_name) VALUES (?, ?, ?, ?)',
          ).run(saleId, p.discount.kind, p.discount.idNumber, p.discount.name);
        const printJobId = newUuidV7(now);
        db.prepare(
          `INSERT INTO print_job (job_id, sale_id, copy, state, attempts, requested_by, created_utc,
             updated_utc) VALUES (?, ?, 'original', 'pending', 0, ?, ?, ?)`,
        ).run(printJobId, saleId, actor.userId, nowIso, nowIso);
        db.prepare('INSERT INTO till_result (sale_id, user_id, acked_utc) VALUES (?, ?, NULL)').run(
          saleId,
          actor.userId,
        );
        args.audit({
          event: 'sale.completed',
          result: 'ok',
          actorUserId: actor.userId,
          target: `sale:${saleId}`,
          detail: {
            saleId,
            saleNo,
            shiftId: shift.shift_id,
            lines: sale.lines.length,
            gross: sale.gross,
            vatRemoved: sale.vatRemoved,
            discount: sale.discount,
            net: sale.net,
            cashReceived: pay.cashReceived,
            change: pay.change,
            ewalletTotal: pay.ewalletTotal,
            // Only that a discount applied, never the person (FR-042).
            scpwd: p.discount?.kind ?? null,
          },
        });
        if (deps.onSaleCommitted) {
          const wake = deps.onSaleCommitted;
          args.onCommit(() => wake(saleId));
        }
        return { saleId, saleNo, net: sale.net, change: pay.change, printJobId };
      },
    }),
    defineCommand({
      type: 'sale.pendingResult',
      kind: 'R',
      payload: COMMANDS['sale.pendingResult'].payload,
      execute: (args) => {
        const actor = authorize(args, 'sale.sell');
        const anyone = can(actor.role, 'receipt.reprintAny');
        const row = args.db
          .prepare(
            `SELECT t.sale_id FROM till_result t JOIN sale s USING (sale_id)
             WHERE t.acked_utc IS NULL AND (? = 1 OR t.user_id = ?)
             ORDER BY s.completed_utc, s.sale_no LIMIT 1`,
          )
          .get(anyone ? 1 : 0, actor.userId) as { sale_id: string } | undefined;
        const sale = row ? loadSale(args.db, row.sale_id) : null;
        return { sale: sale ? publicView(sale) : null };
      },
    }),
    defineCommand({
      type: 'sale.ackResult',
      kind: 'W',
      payload: COMMANDS['sale.ackResult'].payload,
      execute: (args) => {
        const row = args.db
          .prepare('SELECT user_id, acked_utc FROM till_result WHERE sale_id = ?')
          .get(args.payload.saleId) as { user_id: string; acked_utc: string | null } | undefined;
        if (!row) throw new Rejection('NOT_FOUND', 'No such sale');
        assertCanRead(args, { userId: row.user_id, saleId: args.payload.saleId });
        if (row.acked_utc === null)
          args.db
            .prepare('UPDATE till_result SET acked_utc = ? WHERE sale_id = ?')
            .run(new Date(clock.nowMs()).toISOString(), args.payload.saleId);
        return {};
      },
    }),
    defineCommand({
      type: 'sale.get',
      kind: 'R',
      payload: COMMANDS['sale.get'].payload,
      execute: (args) => {
        const sale = loadSale(args.db, args.payload.saleId);
        if (!sale) throw new Rejection('NOT_FOUND', 'No such sale');
        assertCanRead(args, sale);
        return publicView(sale);
      },
    }),
    defineCommand({
      type: 'sale.list',
      kind: 'R',
      payload: COMMANDS['sale.list'].payload,
      execute: (args) => {
        const actor = authorize(args, 'sale.sell');
        const anyone = can(actor.role, 'receipt.reprintAny');
        const page = args.payload.page ?? 1;
        const size = 50;
        const rows = args.db
          .prepare(
            `SELECT s.sale_id, s.sale_no, s.completed_utc, s.net, s.header_json, j.state
             FROM sale s JOIN print_job j ON j.sale_id = s.sale_id AND j.copy = 'original'
             WHERE s.business_date = ? AND (? = 1 OR s.user_id = ?)
             ORDER BY s.sale_no DESC LIMIT ? OFFSET ?`,
          )
          .all(
            args.payload.businessDate,
            anyone ? 1 : 0,
            actor.userId,
            size + 1,
            (page - 1) * size,
          ) as Array<{
          sale_id: string;
          sale_no: number;
          completed_utc: string;
          net: number;
          header_json: string;
          state: SaleView['printState'];
        }>;
        return {
          sales: rows.slice(0, size).map((r) => ({
            saleId: r.sale_id,
            saleNo: r.sale_no,
            completedUtc: r.completed_utc,
            net: r.net,
            userName: (JSON.parse(r.header_json) as SaleHeader).cashierName,
            printState: r.state,
          })),
          ...(rows.length > size ? { nextPage: page + 1 } : {}),
        };
      },
    }),
  ];
}
