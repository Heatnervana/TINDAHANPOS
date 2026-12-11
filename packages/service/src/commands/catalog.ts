// S2/T013: the catalog (spec US1 FR-001–FR-006; data-model.md product, barcode, stock_movement).
// Products are never deleted; turning one off hides it from the till. Every change is audited with
// the before and after values of the changed fields (FR-005).
import { COMMANDS, newUuidV7, type ProductView } from '@tindahanpos/contracts';
import { isWhole, type Clock, type JsonValue } from '@tindahanpos/domain';
import type { Db } from '@tindahanpos/store-sqlite';
import { authorize } from '../auth/credentials.ts';
import { defineCommand } from '../bus.ts';
import { Rejection } from '../rejection.ts';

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

const PRODUCT_COLUMNS = `p.product_id, p.name, p.sell_type, p.price, p.pieces_per_pack,
  p.piece_price, p.tax_class, p.scpwd_eligible, p.active`;

/** One product with its barcodes and stock, as the till and the products screen see it. */
function view(db: Db, row: ProductRow): ProductView {
  const barcodes = (
    db
      .prepare('SELECT code FROM barcode WHERE product_id = ? ORDER BY code')
      .all(row.product_id) as {
      code: string;
    }[]
  ).map((b) => b.code);
  const stock = db
    .prepare('SELECT ifnull(sum(qty_milli), 0) AS n FROM stock_movement WHERE product_id = ?')
    .get(row.product_id) as { n: number };
  return {
    productId: row.product_id,
    name: row.name,
    sellType: row.sell_type,
    price: row.price,
    piecesPerPack: row.pieces_per_pack,
    piecePrice: row.piece_price,
    taxClass: row.tax_class,
    scpwdEligible: row.scpwd_eligible === 1,
    active: row.active === 1,
    barcodes,
    stockMilli: stock.n,
  };
}

export function getProduct(db: Db, productId: string): ProductRow | undefined {
  return db
    .prepare(`SELECT ${PRODUCT_COLUMNS} FROM product p WHERE p.product_id = ?`)
    .get(productId) as ProductRow | undefined;
}

/** Lower-cased name for search (data-model.md product.search_name; research R-211). */
const searchName = (name: string) => name.toLocaleLowerCase('en-PH');

/** A LIKE pattern that matches the text literally anywhere in the name. */
const containsPattern = (text: string) =>
  `%${searchName(text).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

function assertBarcodesFree(db: Db, codes: readonly string[], ownProductId?: string): void {
  for (const code of codes) {
    const owner = db
      .prepare(
        'SELECT p.product_id, p.name FROM barcode b JOIN product p USING (product_id) WHERE b.code = ?',
      )
      .get(code) as { product_id: string; name: string } | undefined;
    if (owner && owner.product_id !== ownProductId)
      throw new Rejection('BARCODE_TAKEN', `Barcode ${code} is used by another product`, {
        details: { code, productName: owner.name },
      });
  }
}

function assertOpening(sellType: ProductRow['sell_type'], qty: number): void {
  if (sellType !== 'weighed' && !isWhole(qty))
    throw new Rejection('VALIDATION', 'Opening stock of pieces must be whole', {
      details: { field: 'openingStockMilli' },
    });
}

function addOpening(db: Db, productId: string, qty: number, nowIso: string, clock: Clock): void {
  db.prepare(
    `INSERT INTO stock_movement (movement_id, product_id, kind, qty_milli, sale_line_id, at_utc)
     VALUES (?, ?, 'opening', ?, NULL, ?)`,
  ).run(newUuidV7(clock.nowMs()), productId, qty, nowIso);
}

export function catalogCommands(clock: Clock) {
  return [
    defineCommand({
      type: 'product.create',
      kind: 'W',
      payload: COMMANDS['product.create'].payload,
      execute: (args) => {
        const actor = authorize(args, 'catalog.manage');
        const p = args.payload;
        assertBarcodesFree(args.db, p.barcodes);
        if (p.openingStockMilli !== undefined) assertOpening(p.sellType, p.openingStockMilli);
        const now = clock.nowMs();
        const nowIso = new Date(now).toISOString();
        const productId = newUuidV7(now);
        args.db
          .prepare(
            `INSERT INTO product (product_id, name, search_name, sell_type, price, pieces_per_pack,
               piece_price, tax_class, scpwd_eligible, active, created_utc, updated_utc)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
          )
          .run(
            productId,
            p.name,
            searchName(p.name),
            p.sellType,
            p.price,
            p.piecesPerPack ?? null,
            p.piecePrice ?? null,
            p.taxClass,
            p.scpwdEligible ? 1 : 0,
            nowIso,
            nowIso,
          );
        const insertCode = args.db.prepare('INSERT INTO barcode (code, product_id) VALUES (?, ?)');
        for (const code of p.barcodes) insertCode.run(code, productId);
        if (p.openingStockMilli !== undefined)
          addOpening(args.db, productId, p.openingStockMilli, nowIso, clock);
        args.audit({
          event: 'product.created',
          result: 'ok',
          actorUserId: actor.userId,
          target: `product:${productId}`,
          detail: {
            productId,
            name: p.name,
            sellType: p.sellType,
            price: p.price,
            piecesPerPack: p.piecesPerPack ?? null,
            piecePrice: p.piecePrice ?? null,
            taxClass: p.taxClass,
            scpwdEligible: p.scpwdEligible,
            barcodes: p.barcodes,
            openingStockMilli: p.openingStockMilli ?? null,
          },
        });
        return { productId };
      },
    }),
    defineCommand({
      type: 'product.update',
      kind: 'W',
      payload: COMMANDS['product.update'].payload,
      execute: (args) => {
        const actor = authorize(args, 'catalog.manage');
        const p = args.payload;
        const row = getProduct(args.db, p.productId);
        if (!row) throw new Rejection('NOT_FOUND', 'No such product');
        if (p.piecePrice !== undefined && row.sell_type !== 'pack')
          throw new Rejection('VALIDATION', 'A piece price is for packs only', {
            details: { field: 'piecePrice' },
          });
        const current = view(args.db, row);
        const add = (p.addBarcodes ?? []).filter((c) => !current.barcodes.includes(c));
        assertBarcodesFree(args.db, add, row.product_id);
        for (const code of p.removeBarcodes ?? [])
          if (!current.barcodes.includes(code))
            throw new Rejection('VALIDATION', `Barcode ${code} is not on this product`, {
              details: { field: 'removeBarcodes' },
            });
        if (p.openingStockMilli !== undefined) {
          const moved = args.db
            .prepare('SELECT 1 FROM stock_movement WHERE product_id = ? LIMIT 1')
            .get(row.product_id);
          if (moved)
            throw new Rejection(
              'OPENING_STOCK_LOCKED',
              'Opening stock is only for a product without stock movements',
            );
          assertOpening(row.sell_type, p.openingStockMilli);
        }

        const nowIso = new Date(clock.nowMs()).toISOString();
        const before: Record<string, JsonValue> = {};
        const after: Record<string, JsonValue> = {};
        const fields = [
          ['name', 'name', current.name, p.name],
          ['price', 'price', current.price, p.price],
          ['piecePrice', 'piece_price', current.piecePrice, p.piecePrice],
          ['taxClass', 'tax_class', current.taxClass, p.taxClass],
          ['scpwdEligible', 'scpwd_eligible', current.scpwdEligible, p.scpwdEligible],
          ['active', 'active', current.active, p.active],
        ] as const;
        for (const [key, column, was, next] of fields) {
          if (next === undefined || next === was) continue;
          before[key] = was;
          after[key] = next;
          const value = typeof next === 'boolean' ? (next ? 1 : 0) : next;
          args.db
            .prepare(`UPDATE product SET ${column} = ?, updated_utc = ? WHERE product_id = ?`)
            .run(value, nowIso, row.product_id);
          if (key === 'name')
            args.db
              .prepare('UPDATE product SET search_name = ? WHERE product_id = ?')
              .run(searchName(next as string), row.product_id);
        }
        const removed = (p.removeBarcodes ?? []).filter((c) => current.barcodes.includes(c));
        if (add.length > 0 || removed.length > 0) {
          const del = args.db.prepare('DELETE FROM barcode WHERE code = ? AND product_id = ?');
          for (const code of removed) del.run(code, row.product_id);
          const ins = args.db.prepare('INSERT INTO barcode (code, product_id) VALUES (?, ?)');
          for (const code of add) ins.run(code, row.product_id);
          before['barcodes'] = current.barcodes;
          after['barcodes'] = [
            ...current.barcodes.filter((c) => !removed.includes(c)),
            ...add,
          ].sort();
        }
        if (p.openingStockMilli !== undefined) {
          addOpening(args.db, row.product_id, p.openingStockMilli, nowIso, clock);
          before['openingStockMilli'] = null;
          after['openingStockMilli'] = p.openingStockMilli;
        }
        if (Object.keys(after).length > 0)
          args.audit({
            event: 'product.updated',
            result: 'ok',
            actorUserId: actor.userId,
            target: `product:${row.product_id}`,
            detail: { productId: row.product_id, before, after },
          });
        return {};
      },
    }),
    defineCommand({
      type: 'product.list',
      kind: 'R',
      payload: COMMANDS['product.list'].payload,
      execute: (args) => {
        authorize(args, 'catalog.manage');
        const { query, includeInactive } = args.payload;
        const rows = args.db
          .prepare(
            `SELECT ${PRODUCT_COLUMNS} FROM product p
             WHERE (? = 1 OR p.active = 1) AND (? IS NULL OR p.search_name LIKE ? ESCAPE '\\')
             ORDER BY p.search_name, p.product_id`,
          )
          .all(
            includeInactive ? 1 : 0,
            query ? 1 : null,
            query ? containsPattern(query) : null,
          ) as ProductRow[];
        return rows.map((r) => view(args.db, r));
      },
    }),
    defineCommand({
      type: 'product.lookup',
      kind: 'R',
      payload: COMMANDS['product.lookup'].payload,
      execute: (args) => {
        const p = args.payload;
        const rows =
          'barcode' in p
            ? (args.db
                .prepare(
                  `SELECT ${PRODUCT_COLUMNS} FROM barcode b JOIN product p USING (product_id)
                   WHERE b.code = ? AND p.active = 1`,
                )
                .all(p.barcode) as ProductRow[])
            : (args.db
                .prepare(
                  `SELECT ${PRODUCT_COLUMNS} FROM product p
                   WHERE p.active = 1 AND p.search_name LIKE ? ESCAPE '\\'
                   ORDER BY p.search_name, p.product_id LIMIT 50`,
                )
                .all(containsPattern(p.query)) as ProductRow[]);
        return { products: rows.map((r) => view(args.db, r)) };
      },
    }),
  ];
}
