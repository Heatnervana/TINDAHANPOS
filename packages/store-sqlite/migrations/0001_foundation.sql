-- 0001_foundation.sql: S1 Store Foundation schema (specs/001-store-foundation/data-model.md, task T017).
-- Forward-only. Never edit this file after it ships: its SHA-256 is recorded in schema_migration.
-- Times are ISO-8601 UTC text. Tables are STRICT so SQLite enforces column types.

CREATE TABLE store_meta (
  store_id          TEXT PRIMARY KEY NOT NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('real', 'training')),
  business_name     TEXT NOT NULL CHECK (length(business_name) BETWEEN 1 AND 120),
  trade_name        TEXT CHECK (trade_name IS NULL OR length(trade_name) <= 120),
  address           TEXT NOT NULL CHECK (length(address) BETWEEN 1 AND 300),
  tin               TEXT CHECK (tin IS NULL OR length(tin) <= 20),
  branch_code       TEXT CHECK (branch_code IS NULL OR (length(branch_code) = 5 AND branch_code NOT GLOB '*[^0-9]*')),
  rdo_code          TEXT CHECK (rdo_code IS NULL OR length(rdo_code) <= 10),
  tax_registration  TEXT NOT NULL CHECK (tax_registration IN ('unconfirmed')),
  fiscal_status     TEXT NOT NULL CHECK (fiscal_status IN ('not_activated')),
  currency          TEXT NOT NULL CHECK (currency = 'PHP'),
  timezone          TEXT NOT NULL CHECK (timezone = 'Asia/Manila'),
  idle_lock_minutes INTEGER NOT NULL DEFAULT 5 CHECK (idle_lock_minutes BETWEEN 1 AND 30),
  created_utc       TEXT NOT NULL,
  setup_completed   INTEGER NOT NULL CHECK (setup_completed IN (0, 1))
) STRICT;

CREATE TRIGGER store_meta_single_row BEFORE INSERT ON store_meta
WHEN (SELECT count(*) FROM store_meta) >= 1
BEGIN SELECT RAISE(ABORT, 'only one store_meta row is allowed'); END;

CREATE TRIGGER store_meta_immutable BEFORE UPDATE OF store_id, kind ON store_meta
WHEN NEW.store_id IS NOT OLD.store_id OR NEW.kind IS NOT OLD.kind
BEGIN SELECT RAISE(ABORT, 'store_id and kind are immutable'); END;

CREATE TRIGGER store_meta_no_delete BEFORE DELETE ON store_meta
BEGIN SELECT RAISE(ABORT, 'store_meta cannot be deleted'); END;

CREATE TABLE register (
  register_id TEXT PRIMARY KEY NOT NULL,
  name        TEXT NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 40),
  number      INTEGER NOT NULL UNIQUE CHECK (number BETWEEN 1 AND 99),
  active      INTEGER NOT NULL CHECK (active IN (0, 1))
) STRICT;

-- S1: at most one active register here; the service ensures exactly one.
CREATE UNIQUE INDEX register_one_active ON register (active) WHERE active = 1;

CREATE TABLE app_user (
  user_id          TEXT PRIMARY KEY NOT NULL,
  username         TEXT NOT NULL UNIQUE
                   CHECK (length(username) BETWEEN 3 AND 32 AND username NOT GLOB '*[^a-z0-9._-]*'),
  display_name     TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 60),
  role             TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'cashier')),
  secret_kind      TEXT NOT NULL CHECK (
                     (role = 'cashier' AND secret_kind = 'pin') OR
                     (role <> 'cashier' AND secret_kind = 'password')),
  secret_hash      TEXT NOT NULL,
  active           INTEGER NOT NULL CHECK (active IN (0, 1)),
  failed_count     INTEGER NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  locked_until_utc TEXT,
  created_utc      TEXT NOT NULL,
  updated_utc      TEXT NOT NULL
) STRICT;

-- FR-024: the last active owner can be neither deactivated nor demoted (the service checks first).
CREATE TRIGGER app_user_keep_last_owner BEFORE UPDATE OF active, role ON app_user
WHEN OLD.role = 'owner' AND OLD.active = 1 AND (NEW.active = 0 OR NEW.role <> 'owner')
 AND (SELECT count(*) FROM app_user WHERE role = 'owner' AND active = 1 AND user_id <> OLD.user_id) = 0
BEGIN SELECT RAISE(ABORT, 'cannot remove the last active owner'); END;

CREATE TRIGGER app_user_no_delete BEFORE DELETE ON app_user
BEGIN SELECT RAISE(ABORT, 'users are deactivated, never deleted'); END;

CREATE TABLE recovery_code (
  code_id          TEXT PRIMARY KEY NOT NULL,
  code_hash        TEXT NOT NULL,
  issued_utc       TEXT NOT NULL,
  consumed_utc     TEXT,
  failed_count     INTEGER NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  locked_until_utc TEXT
) STRICT;

-- Exactly one unconsumed code at a time.
CREATE UNIQUE INDEX recovery_code_one_open ON recovery_code (ifnull(consumed_utc, 'open')) WHERE consumed_utc IS NULL;

CREATE TABLE session (
  session_id  TEXT PRIMARY KEY NOT NULL,
  user_id     TEXT NOT NULL REFERENCES app_user (user_id),
  register_id TEXT NOT NULL REFERENCES register (register_id),
  started_utc TEXT NOT NULL,
  ended_utc   TEXT,
  end_reason  TEXT CHECK (end_reason IS NULL OR end_reason IN ('signout', 'switch', 'deactivated', 'secret_reset', 'restart'))
) STRICT;

CREATE INDEX session_open ON session (user_id) WHERE ended_utc IS NULL;

CREATE TABLE override_approval (
  approval_id       TEXT PRIMARY KEY NOT NULL,
  requester_user_id TEXT NOT NULL REFERENCES app_user (user_id),
  approver_user_id  TEXT NOT NULL REFERENCES app_user (user_id),
  operation         TEXT NOT NULL,
  target            TEXT NOT NULL,
  request_hash      TEXT NOT NULL CHECK (length(request_hash) = 64),
  reason            TEXT NOT NULL CHECK (length(trim(reason)) >= 3),
  issued_utc        TEXT NOT NULL,
  expires_utc       TEXT NOT NULL,
  consumed_op_id    TEXT UNIQUE,
  CHECK (approver_user_id <> requester_user_id)
) STRICT;

CREATE TABLE audit_entry (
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
    'register.updated'
  )),
  target           TEXT,
  reason           TEXT,
  result           TEXT NOT NULL CHECK (result IN ('ok', 'denied', 'failed', 'cancelled')),
  op_id            TEXT,
  detail_json      TEXT NOT NULL CHECK (json_valid(detail_json)),
  prev_hash        TEXT NOT NULL CHECK (length(prev_hash) = 64),
  hash             TEXT NOT NULL CHECK (length(hash) = 64)
) STRICT;

CREATE INDEX audit_entry_at ON audit_entry (at_utc);
CREATE INDEX audit_entry_actor ON audit_entry (actor_user_id, at_utc);
CREATE INDEX audit_entry_event ON audit_entry (event, at_utc);
CREATE INDEX audit_entry_op ON audit_entry (op_id) WHERE op_id IS NOT NULL;

-- FR-031: audit history is append-only for every application operation.
CREATE TRIGGER audit_entry_no_update BEFORE UPDATE ON audit_entry
BEGIN SELECT RAISE(ABORT, 'audit is append-only'); END;

CREATE TRIGGER audit_entry_no_delete BEFORE DELETE ON audit_entry
BEGIN SELECT RAISE(ABORT, 'audit is append-only'); END;

CREATE TABLE operation_result (
  op_id            TEXT PRIMARY KEY NOT NULL,
  type             TEXT NOT NULL,
  request_hash     TEXT NOT NULL CHECK (length(request_hash) = 64),
  status           TEXT NOT NULL CHECK (status IN ('ok', 'rejected')),
  result_json      TEXT NOT NULL CHECK (json_valid(result_json)),
  committed_at_utc TEXT NOT NULL
) STRICT;

CREATE TABLE schema_migration (
  version       INTEGER PRIMARY KEY NOT NULL,
  name          TEXT NOT NULL,
  checksum      TEXT NOT NULL,
  applied_utc   TEXT NOT NULL,
  app_version   TEXT NOT NULL,
  snapshot_path TEXT
) STRICT;

CREATE TABLE backup_record (
  backup_id   TEXT PRIMARY KEY NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('manual', 'pre_migration')),
  path        TEXT NOT NULL,
  size_bytes  INTEGER NOT NULL CHECK (size_bytes >= 0),
  verified    INTEGER NOT NULL CHECK (verified IN (0, 1)),
  detail_json TEXT NOT NULL CHECK (json_valid(detail_json)),
  created_utc TEXT NOT NULL
) STRICT;
