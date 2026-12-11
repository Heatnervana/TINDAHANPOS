// S2/T005: migration 0004 (specs/002-first-sale/data-model.md, research R-202).
import path from 'node:path';
import { systemClock } from '@tindahanpos/domain';
import { describe, expect, it } from 'vitest';
import { loadFixtureStore } from '../../../tools/fixtures/load.ts';
import { AuditWriter, migrate, MIGRATIONS, openStore, verifyChain, type Db } from '../src/index.ts';
import { tempDir } from './helpers.ts';

const V3 = MIGRATIONS.slice(0, 3);
const DATASET = { seed: 20261211, auditEntries: 400, endUtc: '2026-12-01T00:00:00.000Z' };
const NOW = '2026-12-11T01:00:00.000Z';

function storeAt3(): Db {
  const file = path.join(tempDir(), 'store.db');
  loadFixtureStore(file, { ...DATASET, migrations: V3 });
  return openStore(file);
}

function upgraded(): Db {
  const db = storeAt3();
  migrate(db, { appVersion: '0.2.0+test' });
  return db;
}

const one = <T>(db: Db, sql: string, ...args: unknown[]) => db.prepare(sql).get(...args) as T;

function ids(db: Db) {
  const { register_id } = one<{ register_id: string }>(db, 'SELECT register_id FROM register');
  const { user_id } = one<{ user_id: string }>(db, 'SELECT user_id FROM app_user LIMIT 1');
  return { register: register_id, user: user_id };
}

/** Inserts a product, an open shift and a complete one-line cash sale with its print job. */
function seedSale(db: Db) {
  const { register, user } = ids(db);
  db.prepare(
    `INSERT INTO product VALUES ('p1', 'Test noodles', 'test noodles', 'piece', 1500, NULL, NULL,
      'taxable', 1, 1, ?, ?)`,
  ).run(NOW, NOW);
  db.prepare(
    `INSERT INTO shift (shift_id, register_id, opened_by, opened_utc, business_date, opening_float)
     VALUES ('sh1', ?, ?, ?, '2026-12-11', 100000)`,
  ).run(register, user, NOW);
  db.prepare(
    `INSERT INTO sale VALUES ('s1', 1, ?, 'sh1', ?, ?, '2026-12-11', 'PHP', 1500, 0, 0, 1500,
      2000, 500, 0, 0, 0, '{}', '{}', 'op-1')`,
  ).run(register, user, NOW);
  db.prepare(
    `INSERT INTO sale_line VALUES ('l1', 's1', 1, 'p1', 'Test noodles', 'piece', 1000, 1500, 1500,
      0, 0, 1500, 'taxable', 0)`,
  ).run();
  db.prepare(`INSERT INTO sale_payment VALUES ('pay1', 's1', 'cash', 2000, 500, NULL)`).run();
  db.prepare(`INSERT INTO sale_discount VALUES ('s1', 'senior', 'ID-0001', 'Test Customer')`).run();
  db.prepare(`INSERT INTO stock_movement VALUES ('m1', 'p1', 'sale', -1000, 'l1', ?)`).run(NOW);
  db.prepare(
    `INSERT INTO print_job (job_id, sale_id, copy, state, attempts, requested_by, created_utc,
      updated_utc) VALUES ('j1', 's1', 'original', 'pending', 0, ?, ?, ?)`,
  ).run(user, NOW, NOW);
  db.prepare(`INSERT INTO till_result VALUES ('s1', ?, NULL)`).run(user);
  return { register, user };
}

describe('migration 0004 on a version-3 store (R-202)', () => {
  it('upgrades to 4 and keeps the audit chain, its head and its triggers', () => {
    const db = storeAt3();
    const before = verifyChain(db);
    expect(before).toMatchObject({ ok: true });
    const head = one<{ seq: number; hash: string }>(db, 'SELECT seq, hash FROM audit_head');
    const rows = db.prepare('SELECT * FROM audit_entry ORDER BY seq').raw().all();

    expect(migrate(db, { appVersion: '0.2.0+test' })).toMatchObject({
      fromVersion: 3,
      toVersion: 4,
    });
    expect(db.prepare('SELECT * FROM audit_entry ORDER BY seq').raw().all()).toEqual(rows);
    expect(verifyChain(db)).toEqual(before);
    expect(one(db, 'SELECT seq, hash FROM audit_head')).toEqual(head);
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');

    // New codes are accepted, the head follows, and the audit stays append-only.
    const row = new AuditWriter(db, systemClock).append({ event: 'sale.completed', result: 'ok' });
    expect(one(db, 'SELECT seq FROM audit_head')).toEqual({ seq: row.seq });
    expect(verifyChain(db)).toMatchObject({ ok: true, lastSeq: row.seq });
    expect(() => db.prepare('UPDATE audit_entry SET reason = ? WHERE seq = 1').run('x')).toThrow(
      /append-only/,
    );
    expect(() => db.prepare('DELETE FROM audit_entry WHERE seq = ?').run(row.seq)).toThrow(
      /append-only/,
    );
    expect(() =>
      db
        .prepare(
          `INSERT INTO audit_entry (seq, entry_id, at_utc, business_time, clock_anomaly, event,
           result, detail_json, prev_hash, hash) VALUES (99999, 'x', 'a', 'b', 0, 'no.such', 'ok',
           '{}', ?, ?)`,
        )
        .run('0'.repeat(64), '0'.repeat(64)),
    ).toThrow(/CHECK/);
    db.close();
  });

  it('creates the default sales settings and one sale series per register', () => {
    const db = upgraded();
    expect(
      one(
        db,
        'SELECT tax_status, vat_rate, scpwd_rate, scpwd_vat_removal, printer_kind, paper_width FROM sales_settings',
      ),
    ).toEqual({
      tax_status: 'non_vat',
      vat_rate: 1200,
      scpwd_rate: 2000,
      scpwd_vat_removal: 1,
      printer_kind: 'preview',
      paper_width: 48,
    });
    const { register } = ids(db);
    expect(one(db, 'SELECT next_no FROM sale_series WHERE register_id = ?', register)).toEqual({
      next_no: 1,
    });
    expect(() => db.prepare('UPDATE sale_series SET next_no = 3').run()).toThrow(/forward/);
    db.prepare('UPDATE sale_series SET next_no = next_no + 1').run();
    expect(() => db.prepare('DELETE FROM sale_series').run()).toThrow();
    expect(() => db.prepare('DELETE FROM sales_settings').run()).toThrow();
    db.close();
  });

  it('keeps sales, lines, payments, discounts and stock movements append-only', () => {
    const db = upgraded();
    seedSale(db);
    for (const [table, col] of [
      ['sale', 'net'],
      ['sale_line', 'net'],
      ['sale_payment', 'amount'],
      ['sale_discount', 'customer_name'],
      ['stock_movement', 'qty_milli'],
    ] as const) {
      expect(() => db.prepare(`UPDATE ${table} SET ${col} = ${col}`).run(), table).toThrow(
        /append-only/,
      );
      expect(() => db.prepare(`DELETE FROM ${table}`).run(), table).toThrow(/append-only/);
    }
    expect(() => db.prepare("DELETE FROM product WHERE product_id = 'p1'").run()).toThrow();
    db.close();
  });

  it('enforces the money identities on sales and lines', () => {
    const db = upgraded();
    const { register, user } = seedSale(db);
    // net ≠ gross − VAT removed − discount
    expect(() =>
      db
        .prepare(
          `INSERT INTO sale VALUES ('s2', 2, ?, 'sh1', ?, ?, '2026-12-11', 'PHP', 1500, 0, 0, 1400,
            1400, 0, 0, 0, 0, '{}', '{}', 'op-2')`,
        )
        .run(register, user, NOW),
    ).toThrow(/CHECK/);
    // e-wallet + received − change ≠ net
    expect(() =>
      db
        .prepare(
          `INSERT INTO sale VALUES ('s2', 2, ?, 'sh1', ?, ?, '2026-12-11', 'PHP', 1500, 0, 0, 1500,
            2000, 400, 0, 0, 0, '{}', '{}', 'op-2')`,
        )
        .run(register, user, NOW),
    ).toThrow(/CHECK/);
    // the same sale number twice in a register
    expect(() =>
      db
        .prepare(
          `INSERT INTO sale VALUES ('s2', 1, ?, 'sh1', ?, ?, '2026-12-11', 'PHP', 1500, 0, 0, 1500,
            1500, 0, 0, 0, 0, '{}', '{}', 'op-2')`,
        )
        .run(register, user, NOW),
    ).toThrow(/UNIQUE/);
    // a fractional piece line
    expect(() =>
      db
        .prepare(
          `INSERT INTO sale_line VALUES ('l2', 's1', 2, 'p1', 'Test noodles', 'piece', 1500, 1500,
            2250, 0, 0, 2250, 'taxable', 0)`,
        )
        .run(),
    ).toThrow(/CHECK/);
    // a second cash payment
    expect(() =>
      db.prepare(`INSERT INTO sale_payment VALUES ('pay2', 's1', 'cash', 0, 0, NULL)`).run(),
    ).toThrow(/UNIQUE/);
    // an e-wallet reference that is too short
    expect(() =>
      db.prepare(`INSERT INTO sale_payment VALUES ('pay3', 's1', 'gcash', 100, 0, '12345')`).run(),
    ).toThrow(/CHECK/);
    db.close();
  });

  it('allows only the print-job state machine edges (data-model.md print_job.state)', () => {
    const db = upgraded();
    seedSale(db);
    const set = (state: string) =>
      db
        .prepare("UPDATE print_job SET state = ?, updated_utc = 'x' WHERE job_id = 'j1'")
        .run(state);
    expect(() => set('printed')).toThrow(/not allowed/); // pending → printed
    set('printing');
    expect(() => set('pending')).toThrow(/not allowed/);
    set('failed');
    set('printing');
    set('unknown');
    for (const s of ['printing', 'printed', 'failed', 'pending'])
      expect(() => set(s), s).toThrow(/not allowed/);
    expect(() =>
      db.prepare("UPDATE print_job SET attempts = attempts + 1 WHERE job_id = 'j1'").run(),
    ).toThrow(/not allowed/);
    // One original per sale.
    const { user } = ids(db);
    expect(() =>
      db
        .prepare(
          `INSERT INTO print_job (job_id, sale_id, copy, state, attempts, requested_by, created_utc,
            updated_utc) VALUES ('j2', 's1', 'original', 'pending', 0, ?, ?, ?)`,
        )
        .run(user, NOW, NOW),
    ).toThrow(/UNIQUE/);
    expect(() => db.prepare('DELETE FROM print_job').run()).toThrow();
    db.close();
  });

  it('keeps one open shift per register and allows only the close', () => {
    const db = upgraded();
    const { register, user } = seedSale(db);
    expect(() =>
      db
        .prepare(
          `INSERT INTO shift (shift_id, register_id, opened_by, opened_utc, business_date,
            opening_float) VALUES ('sh2', ?, ?, ?, '2026-12-11', 0)`,
        )
        .run(register, user, NOW),
    ).toThrow(/UNIQUE/);
    expect(() =>
      db.prepare("UPDATE shift SET opening_float = 1 WHERE shift_id = 'sh1'").run(),
    ).toThrow(/closed, once/);
    // A close must set every close field, with variance = counted − expected.
    expect(() =>
      db
        .prepare(
          "UPDATE shift SET closed_utc = ?, closed_by = ?, counted = 101000, expected = 101500, variance = 0 WHERE shift_id = 'sh1'",
        )
        .run(NOW, user),
    ).toThrow(/CHECK/);
    db.prepare(
      "UPDATE shift SET closed_utc = ?, closed_by = ?, counted = 101000, expected = 101500, variance = -500 WHERE shift_id = 'sh1'",
    ).run(NOW, user);
    expect(() =>
      db.prepare("UPDATE shift SET counted = 101500, variance = 0 WHERE shift_id = 'sh1'").run(),
    ).toThrow(/closed, once/);
    expect(() => db.prepare('DELETE FROM shift').run()).toThrow();
    // Closed: a new shift can open.
    db.prepare(
      `INSERT INTO shift (shift_id, register_id, opened_by, opened_utc, business_date, opening_float)
       VALUES ('sh2', ?, ?, ?, '2026-12-11', 0)`,
    ).run(register, user, NOW);
    db.close();
  });

  it('fixes the sell type once stock moved, allows one opening and acks a result once', () => {
    const db = upgraded();
    seedSale(db);
    expect(() =>
      db.prepare("UPDATE product SET sell_type = 'weighed' WHERE product_id = 'p1'").run(),
    ).toThrow(/fixed/);
    db.prepare("UPDATE product SET price = 1600, updated_utc = 'x' WHERE product_id = 'p1'").run();
    db.prepare(`INSERT INTO stock_movement VALUES ('m2', 'p1', 'opening', 24000, NULL, ?)`).run(
      NOW,
    );
    expect(() =>
      db
        .prepare(`INSERT INTO stock_movement VALUES ('m3', 'p1', 'opening', 1000, NULL, ?)`)
        .run(NOW),
    ).toThrow(/UNIQUE/);
    expect(() => db.prepare("INSERT INTO barcode VALUES ('48-0001', 'p1')").run()).toThrow(/CHECK/);
    db.prepare("INSERT INTO barcode VALUES ('4800000000093', 'p1')").run();
    expect(() => db.prepare("INSERT INTO barcode VALUES ('4800000000093', 'p1')").run()).toThrow(
      /UNIQUE/,
    );
    db.prepare("UPDATE till_result SET acked_utc = ? WHERE sale_id = 's1'").run(NOW);
    expect(() =>
      db.prepare("UPDATE till_result SET acked_utc = 'y' WHERE sale_id = 's1'").run(),
    ).toThrow(/once/);
    db.close();
  });

  it('gives a register created after the migration its own series', () => {
    const db = upgraded();
    db.prepare("INSERT INTO register VALUES ('r-new', 'Till 2', 2, 0)").run();
    expect(one(db, "SELECT next_no FROM sale_series WHERE register_id = 'r-new'")).toEqual({
      next_no: 1,
    });
    db.close();
  });
});
