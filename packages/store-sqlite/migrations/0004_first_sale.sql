-- 0004_first_sale.sql: S2 First Sale schema (specs/002-first-sale/data-model.md, task S2/T008).
-- Forward-only. Never edit this file after it ships: its SHA-256 is recorded in schema_migration.
-- Money is INTEGER centavos, quantities INTEGER milli-units, rates INTEGER hundredths of a percent.

-- Sales and tax settings: one row, defaults from unvalidated research (spec FR-040).
CREATE TABLE sales_settings (
  id                INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  tax_status        TEXT NOT NULL CHECK (tax_status IN ('non_vat', 'vat')),
  vat_rate          INTEGER NOT NULL CHECK (vat_rate BETWEEN 1 AND 5000),
  scpwd_rate        INTEGER NOT NULL CHECK (scpwd_rate BETWEEN 0 AND 10000),
  scpwd_vat_removal INTEGER NOT NULL CHECK (scpwd_vat_removal IN (0, 1)),
  printer_kind      TEXT NOT NULL CHECK (printer_kind IN ('preview', 'windows')),
  printer_name      TEXT CHECK (printer_name IS NULL OR length(printer_name) BETWEEN 1 AND 200),
  paper_width       INTEGER NOT NULL CHECK (paper_width IN (32, 48)),
  updated_utc       TEXT NOT NULL,
  CHECK (printer_kind = 'preview' OR printer_name IS NOT NULL)
) STRICT;

INSERT INTO sales_settings (id, tax_status, vat_rate, scpwd_rate, scpwd_vat_removal, printer_kind,
  printer_name, paper_width, updated_utc)
VALUES (1, 'non_vat', 1200, 2000, 1, 'preview', NULL, 48, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

CREATE TRIGGER sales_settings_no_delete BEFORE DELETE ON sales_settings
BEGIN SELECT RAISE(ABORT, 'sales settings cannot be deleted'); END;

-- Catalog (FR-001–FR-006).
CREATE TABLE product (
  product_id      TEXT PRIMARY KEY NOT NULL,
  name            TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  search_name     TEXT NOT NULL,
  sell_type       TEXT NOT NULL CHECK (sell_type IN ('piece', 'pack', 'weighed')),
  price           INTEGER NOT NULL CHECK (price BETWEEN 1 AND 100000000),
  pieces_per_pack INTEGER CHECK (pieces_per_pack IS NULL OR pieces_per_pack BETWEEN 2 AND 1000),
  piece_price     INTEGER CHECK (piece_price IS NULL OR piece_price BETWEEN 1 AND 100000000),
  tax_class       TEXT NOT NULL CHECK (tax_class IN ('taxable', 'exempt')),
  scpwd_eligible  INTEGER NOT NULL CHECK (scpwd_eligible IN (0, 1)),
  active          INTEGER NOT NULL CHECK (active IN (0, 1)),
  created_utc     TEXT NOT NULL,
  updated_utc     TEXT NOT NULL,
  CHECK ((sell_type = 'pack') = (pieces_per_pack IS NOT NULL)),
  CHECK ((sell_type = 'pack') = (piece_price IS NOT NULL))
) STRICT;

CREATE INDEX product_search ON product (search_name);

CREATE TRIGGER product_no_delete BEFORE DELETE ON product
BEGIN SELECT RAISE(ABORT, 'products are turned off, never deleted'); END;

CREATE TABLE barcode (
  code       TEXT PRIMARY KEY NOT NULL
             CHECK (length(code) BETWEEN 4 AND 32 AND code NOT GLOB '*[^0-9A-Za-z]*'),
  product_id TEXT NOT NULL REFERENCES product (product_id)
) STRICT;

CREATE INDEX barcode_product ON barcode (product_id);

-- Stock movements: append-only; the balance is their sum (FR-004, FR-026, FR-027).
CREATE TABLE stock_movement (
  movement_id  TEXT PRIMARY KEY NOT NULL,
  product_id   TEXT NOT NULL REFERENCES product (product_id),
  kind         TEXT NOT NULL CHECK (kind IN ('opening', 'sale')),
  qty_milli    INTEGER NOT NULL CHECK (qty_milli <> 0),
  sale_line_id TEXT REFERENCES sale_line (sale_line_id),
  at_utc       TEXT NOT NULL,
  CHECK ((kind = 'sale') = (sale_line_id IS NOT NULL)),
  CHECK (kind <> 'opening' OR qty_milli > 0),
  CHECK (kind <> 'sale' OR qty_milli < 0)
) STRICT;

CREATE INDEX stock_movement_product ON stock_movement (product_id);
CREATE UNIQUE INDEX stock_movement_one_opening ON stock_movement (product_id) WHERE kind = 'opening';

CREATE TRIGGER stock_movement_no_update BEFORE UPDATE ON stock_movement
BEGIN SELECT RAISE(ABORT, 'stock movements are append-only'); END;

CREATE TRIGGER stock_movement_no_delete BEFORE DELETE ON stock_movement
BEGIN SELECT RAISE(ABORT, 'stock movements are append-only'); END;

-- A product's sell type and pack size are fixed once it has stock movements (stock is in pieces).
CREATE TRIGGER product_sell_type_fixed BEFORE UPDATE OF sell_type, pieces_per_pack ON product
WHEN (NEW.sell_type IS NOT OLD.sell_type OR NEW.pieces_per_pack IS NOT OLD.pieces_per_pack)
  AND EXISTS (SELECT 1 FROM stock_movement WHERE product_id = OLD.product_id)
BEGIN SELECT RAISE(ABORT, 'the sell type is fixed once the product has stock movements'); END;

-- Shifts (FR-010–FR-012): one open shift per register; the close is the only change.
CREATE TABLE shift (
  shift_id      TEXT PRIMARY KEY NOT NULL,
  register_id   TEXT NOT NULL REFERENCES register (register_id),
  opened_by     TEXT NOT NULL REFERENCES app_user (user_id),
  opened_utc    TEXT NOT NULL,
  business_date TEXT NOT NULL CHECK (business_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  opening_float INTEGER NOT NULL CHECK (opening_float BETWEEN 0 AND 100000000),
  closed_by     TEXT REFERENCES app_user (user_id),
  closed_utc    TEXT,
  counted       INTEGER CHECK (counted IS NULL OR counted BETWEEN 0 AND 1000000000),
  expected      INTEGER,
  variance      INTEGER,
  CHECK ((closed_utc IS NULL) = (closed_by IS NULL)),
  CHECK ((closed_utc IS NULL) = (counted IS NULL)),
  CHECK ((closed_utc IS NULL) = (expected IS NULL)),
  CHECK ((closed_utc IS NULL) = (variance IS NULL)),
  CHECK (variance IS NULL OR variance = counted - expected)
) STRICT;

CREATE UNIQUE INDEX shift_one_open ON shift (register_id) WHERE closed_utc IS NULL;
CREATE INDEX shift_business_date ON shift (business_date);

CREATE TRIGGER shift_close_only BEFORE UPDATE ON shift
WHEN OLD.closed_utc IS NOT NULL
  OR NEW.closed_utc IS NULL
  OR NEW.shift_id IS NOT OLD.shift_id
  OR NEW.register_id IS NOT OLD.register_id
  OR NEW.opened_by IS NOT OLD.opened_by
  OR NEW.opened_utc IS NOT OLD.opened_utc
  OR NEW.business_date IS NOT OLD.business_date
  OR NEW.opening_float IS NOT OLD.opening_float
BEGIN SELECT RAISE(ABORT, 'a shift changes only when it is closed, once'); END;

CREATE TRIGGER shift_no_delete BEFORE DELETE ON shift
BEGIN SELECT RAISE(ABORT, 'shifts cannot be deleted'); END;

-- Sale numbers: a gap-free series per register (FR-025). The counter moves by exactly 1.
CREATE TABLE sale_series (
  register_id TEXT PRIMARY KEY NOT NULL REFERENCES register (register_id),
  next_no     INTEGER NOT NULL CHECK (next_no >= 1)
) STRICT;

INSERT INTO sale_series (register_id, next_no) SELECT register_id, 1 FROM register;

CREATE TRIGGER register_sale_series AFTER INSERT ON register
BEGIN INSERT INTO sale_series (register_id, next_no) VALUES (NEW.register_id, 1); END;

CREATE TRIGGER sale_series_forward BEFORE UPDATE ON sale_series
WHEN NEW.next_no <> OLD.next_no + 1 OR NEW.register_id IS NOT OLD.register_id
BEGIN SELECT RAISE(ABORT, 'the sale series only moves forward by one'); END;

CREATE TRIGGER sale_series_no_delete BEFORE DELETE ON sale_series
BEGIN SELECT RAISE(ABORT, 'the sale series cannot be deleted'); END;

-- Sales (FR-020–FR-028): append-only.
CREATE TABLE sale (
  sale_id          TEXT PRIMARY KEY NOT NULL,
  sale_no          INTEGER NOT NULL CHECK (sale_no >= 1),
  register_id      TEXT NOT NULL REFERENCES register (register_id),
  shift_id         TEXT NOT NULL REFERENCES shift (shift_id),
  user_id          TEXT NOT NULL REFERENCES app_user (user_id),
  completed_utc    TEXT NOT NULL,
  business_date    TEXT NOT NULL CHECK (business_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  currency         TEXT NOT NULL CHECK (currency = 'PHP'),
  gross            INTEGER NOT NULL CHECK (gross >= 0),
  vat_removed      INTEGER NOT NULL CHECK (vat_removed >= 0),
  discount         INTEGER NOT NULL CHECK (discount >= 0),
  net              INTEGER NOT NULL CHECK (net >= 0),
  cash_received    INTEGER NOT NULL CHECK (cash_received >= 0),
  change_given     INTEGER NOT NULL CHECK (change_given >= 0 AND change_given <= cash_received),
  ewallet_total    INTEGER NOT NULL CHECK (ewallet_total >= 0),
  vat_included     INTEGER NOT NULL CHECK (vat_included >= 0),
  vat_exempt_sales INTEGER NOT NULL CHECK (vat_exempt_sales >= 0),
  settings_json    TEXT NOT NULL CHECK (json_valid(settings_json)),
  header_json      TEXT NOT NULL CHECK (json_valid(header_json)),
  op_id            TEXT NOT NULL UNIQUE,
  CHECK (net = gross - vat_removed - discount),
  CHECK (ewallet_total + cash_received - change_given = net),
  UNIQUE (register_id, sale_no)
) STRICT;

CREATE INDEX sale_business_date ON sale (business_date);
CREATE INDEX sale_shift ON sale (shift_id);
CREATE INDEX sale_user ON sale (user_id, business_date);

CREATE TABLE sale_line (
  sale_line_id  TEXT PRIMARY KEY NOT NULL,
  sale_id       TEXT NOT NULL REFERENCES sale (sale_id),
  line_no       INTEGER NOT NULL CHECK (line_no >= 1),
  product_id    TEXT NOT NULL REFERENCES product (product_id),
  name          TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  unit          TEXT NOT NULL CHECK (unit IN ('piece', 'pack', 'kg')),
  qty_milli     INTEGER NOT NULL CHECK (qty_milli BETWEEN 1 AND 100000000),
  unit_price    INTEGER NOT NULL CHECK (unit_price BETWEEN 1 AND 100000000),
  gross         INTEGER NOT NULL CHECK (gross BETWEEN 1 AND 1000000000),
  vat_removed   INTEGER NOT NULL CHECK (vat_removed >= 0),
  discount      INTEGER NOT NULL CHECK (discount >= 0),
  net           INTEGER NOT NULL CHECK (net >= 0),
  tax_class     TEXT NOT NULL CHECK (tax_class IN ('taxable', 'exempt')),
  scpwd_applied INTEGER NOT NULL CHECK (scpwd_applied IN (0, 1)),
  CHECK (net = gross - vat_removed - discount),
  CHECK (unit = 'kg' OR qty_milli % 1000 = 0),
  UNIQUE (sale_id, line_no)
) STRICT;

CREATE TABLE sale_payment (
  payment_id   TEXT PRIMARY KEY NOT NULL,
  sale_id      TEXT NOT NULL REFERENCES sale (sale_id),
  kind         TEXT NOT NULL CHECK (kind IN ('cash', 'gcash', 'maya')),
  amount       INTEGER NOT NULL,
  change_given INTEGER NOT NULL,
  reference    TEXT,
  CHECK (kind <> 'cash' OR (reference IS NULL AND amount BETWEEN 0 AND 100000000
    AND change_given BETWEEN 0 AND amount)),
  CHECK (kind = 'cash' OR (amount >= 1 AND change_given = 0 AND length(reference) BETWEEN 6 AND 30
    AND reference NOT GLOB '*[^0-9A-Za-z]*'))
) STRICT;

CREATE INDEX sale_payment_sale ON sale_payment (sale_id);
CREATE UNIQUE INDEX sale_payment_one_cash ON sale_payment (sale_id) WHERE kind = 'cash';

-- Senior/PWD discount record. Personal data: never copied to audit, results, logs or bundles (FR-042).
CREATE TABLE sale_discount (
  sale_id       TEXT PRIMARY KEY NOT NULL REFERENCES sale (sale_id),
  kind          TEXT NOT NULL CHECK (kind IN ('senior', 'pwd')),
  id_number     TEXT NOT NULL CHECK (length(id_number) BETWEEN 4 AND 30),
  customer_name TEXT NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 80)
) STRICT;

CREATE TRIGGER sale_no_update BEFORE UPDATE ON sale
BEGIN SELECT RAISE(ABORT, 'sales are append-only'); END;
CREATE TRIGGER sale_no_delete BEFORE DELETE ON sale
BEGIN SELECT RAISE(ABORT, 'sales are append-only'); END;
CREATE TRIGGER sale_line_no_update BEFORE UPDATE ON sale_line
BEGIN SELECT RAISE(ABORT, 'sales are append-only'); END;
CREATE TRIGGER sale_line_no_delete BEFORE DELETE ON sale_line
BEGIN SELECT RAISE(ABORT, 'sales are append-only'); END;
CREATE TRIGGER sale_payment_no_update BEFORE UPDATE ON sale_payment
BEGIN SELECT RAISE(ABORT, 'sales are append-only'); END;
CREATE TRIGGER sale_payment_no_delete BEFORE DELETE ON sale_payment
BEGIN SELECT RAISE(ABORT, 'sales are append-only'); END;
CREATE TRIGGER sale_discount_no_update BEFORE UPDATE ON sale_discount
BEGIN SELECT RAISE(ABORT, 'sales are append-only'); END;
CREATE TRIGGER sale_discount_no_delete BEFORE DELETE ON sale_discount
BEGIN SELECT RAISE(ABORT, 'sales are append-only'); END;

-- Print jobs (FR-030, FR-031): printed and unknown are final; one original per sale.
CREATE TABLE print_job (
  job_id         TEXT PRIMARY KEY NOT NULL,
  sale_id        TEXT NOT NULL REFERENCES sale (sale_id),
  copy           TEXT NOT NULL CHECK (copy IN ('original', 'reprint')),
  state          TEXT NOT NULL CHECK (state IN ('pending', 'printing', 'printed', 'failed', 'unknown')),
  attempts       INTEGER NOT NULL CHECK (attempts >= 0),
  last_error     TEXT CHECK (last_error IS NULL OR length(last_error) <= 200),
  follows_job_id TEXT REFERENCES print_job (job_id),
  requested_by   TEXT NOT NULL REFERENCES app_user (user_id),
  op_id          TEXT UNIQUE,
  created_utc    TEXT NOT NULL,
  updated_utc    TEXT NOT NULL
) STRICT;

CREATE UNIQUE INDEX print_job_one_original ON print_job (sale_id) WHERE copy = 'original';
CREATE INDEX print_job_sale ON print_job (sale_id);
CREATE INDEX print_job_open ON print_job (state) WHERE state IN ('pending', 'printing', 'failed');

CREATE TRIGGER print_job_transition BEFORE UPDATE ON print_job
WHEN OLD.state IN ('printed', 'unknown')
  OR NEW.job_id IS NOT OLD.job_id
  OR NEW.sale_id IS NOT OLD.sale_id
  OR NEW.copy IS NOT OLD.copy
  OR NEW.requested_by IS NOT OLD.requested_by
  OR NEW.created_utc IS NOT OLD.created_utc
  OR NEW.follows_job_id IS NOT OLD.follows_job_id
  OR NEW.op_id IS NOT OLD.op_id
  OR NEW.attempts < OLD.attempts
  OR (NEW.state IS NOT OLD.state AND NOT (
       (OLD.state IN ('pending', 'failed') AND NEW.state = 'printing')
    OR (OLD.state = 'printing' AND NEW.state IN ('printed', 'failed', 'unknown'))))
BEGIN SELECT RAISE(ABORT, 'print job change not allowed'); END;

CREATE TRIGGER print_job_no_delete BEFORE DELETE ON print_job
BEGIN SELECT RAISE(ABORT, 'print jobs cannot be deleted'); END;

-- A completed sale stays "not yet shown" until the till acknowledges it (FR-029, research R-206).
CREATE TABLE till_result (
  sale_id   TEXT PRIMARY KEY NOT NULL REFERENCES sale (sale_id),
  user_id   TEXT NOT NULL REFERENCES app_user (user_id),
  acked_utc TEXT
) STRICT;

CREATE INDEX till_result_open ON till_result (user_id) WHERE acked_utc IS NULL;

CREATE TRIGGER till_result_ack_once BEFORE UPDATE ON till_result
WHEN OLD.acked_utc IS NOT NULL OR NEW.acked_utc IS NULL
  OR NEW.sale_id IS NOT OLD.sale_id OR NEW.user_id IS NOT OLD.user_id
BEGIN SELECT RAISE(ABORT, 'a result is acknowledged once'); END;

CREATE TRIGGER till_result_no_delete BEFORE DELETE ON till_result
BEGIN SELECT RAISE(ABORT, 'results cannot be deleted'); END;

-- The audit event list gains the S2 codes. SQLite cannot change a CHECK, so the table is rebuilt
-- (research S2/R-202): rows are copied verbatim in seq order (the chain hashes do not depend on the
-- table), then the indexes and triggers of 0001 and 0003 are recreated. DROP TABLE drops the table's
-- triggers before its implicit delete, so the append-only triggers do not fire here.
CREATE TABLE audit_entry_new (
  seq              INTEGER PRIMARY KEY NOT NULL CHECK (seq >= 1),
  entry_id         TEXT NOT NULL UNIQUE,
  at_utc           TEXT NOT NULL,
  business_time    TEXT NOT NULL,
  clock_anomaly    INTEGER NOT NULL CHECK (clock_anomaly IN (0, 1)),
  actor_user_id    TEXT,
  approver_user_id TEXT,
  event            TEXT NOT NULL CHECK (event IN (
    'store.created',
    'training.opened',
    'training.reset',
    'auth.signin',
    'auth.signin_failed',
    'auth.locked_out',
    'session.locked',
    'session.unlocked',
    'session.ended',
    'auth.recovery_used',
    'auth.recovery_failed',
    'user.created',
    'user.updated',
    'user.activated',
    'user.deactivated',
    'user.secret_reset',
    'user.secret_changed',
    'permission.denied',
    'override.approved',
    'override.denied',
    'override.cancelled',
    'override.used',
    'settings.changed',
    'schema.upgraded',
    'schema.upgrade_failed',
    'integrity.ok',
    'integrity.failed',
    'audit.chain_failed',
    'audit.exported',
    'backup.created',
    'backup.failed',
    'diag.bundle_exported',
    'recovery_mode.entered',
    'clock.anomaly',
    'service.restarted',
    'auth.signout',
    'auth.recovery_reissued',
    'training.deleted',
    'register.updated',
    'product.created',
    'product.updated',
    'shift.opened',
    'shift.closed',
    'sale.completed',
    'receipt.reprinted',
    'print.failed',
    'print.unknown'
  )),
  target           TEXT,
  reason           TEXT,
  result           TEXT NOT NULL CHECK (result IN ('ok', 'denied', 'failed', 'cancelled')),
  op_id            TEXT,
  detail_json      TEXT NOT NULL CHECK (json_valid(detail_json)),
  prev_hash        TEXT NOT NULL CHECK (length(prev_hash) = 64),
  hash             TEXT NOT NULL CHECK (length(hash) = 64)
) STRICT;

INSERT INTO audit_entry_new (seq, entry_id, at_utc, business_time, clock_anomaly, actor_user_id,
  approver_user_id, event, target, reason, result, op_id, detail_json, prev_hash, hash)
SELECT seq, entry_id, at_utc, business_time, clock_anomaly, actor_user_id, approver_user_id, event,
  target, reason, result, op_id, detail_json, prev_hash, hash
FROM audit_entry ORDER BY seq;

DROP TABLE audit_entry;
ALTER TABLE audit_entry_new RENAME TO audit_entry;

CREATE INDEX audit_entry_at ON audit_entry (at_utc);
CREATE INDEX audit_entry_actor ON audit_entry (actor_user_id, at_utc);
CREATE INDEX audit_entry_event ON audit_entry (event, at_utc);
CREATE INDEX audit_entry_op ON audit_entry (op_id) WHERE op_id IS NOT NULL;

CREATE TRIGGER audit_entry_no_update BEFORE UPDATE ON audit_entry
BEGIN SELECT RAISE(ABORT, 'audit is append-only'); END;

CREATE TRIGGER audit_entry_no_delete BEFORE DELETE ON audit_entry
BEGIN SELECT RAISE(ABORT, 'audit is append-only'); END;

CREATE TRIGGER audit_head_follow AFTER INSERT ON audit_entry
BEGIN
  INSERT INTO audit_head (id, seq, hash) VALUES (1, NEW.seq, NEW.hash)
    ON CONFLICT (id) DO UPDATE SET seq = excluded.seq, hash = excluded.hash;
END;
