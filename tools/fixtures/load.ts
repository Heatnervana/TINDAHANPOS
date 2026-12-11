// Fixture loader (T043/T044; SC-005): builds a real store file from the synthetic dataset, at the schema
// version the caller picks, so upgrade tests start from representative data. Synthetic data only.
// The users get a placeholder in `secret_hash` (no one signs in to these stores); the audit rows are
// chained with the production hash function, so the chain verifies like a real one.
import { newUuidV7 } from '@tindahanpos/contracts';
import {
  entryHash,
  GENESIS_HASH,
  migrate,
  MIGRATIONS,
  openStore,
  type Migration,
} from '@tindahanpos/store-sqlite';
import { generateAudit, generateUsers, type DatasetOptions } from './dataset.ts';

export interface FixtureStoreOptions extends DatasetOptions {
  /** The schema to build at; default all migrations. Pass `MIGRATIONS.slice(0, 1)` for version 1. */
  migrations?: readonly Migration[];
}

export interface FixtureStore {
  storeId: string;
  users: number;
  audit: number;
}

export function loadFixtureStore(file: string, options: FixtureStoreOptions): FixtureStore {
  const db = openStore(file);
  try {
    migrate(db, { appVersion: '0.0.0+fixture', migrations: options.migrations ?? MIGRATIONS });
    const users = generateUsers(options);
    const storeId = newUuidV7(Date.parse(options.endUtc) - 365 * 24 * 3600_000);
    const created = users[0]?.created_utc ?? options.endUtc;
    let audit = 0;
    db.transaction(() => {
      db.prepare(
        `INSERT INTO store_meta (store_id, kind, business_name, address, tax_registration, fiscal_status,
           currency, timezone, idle_lock_minutes, created_utc, setup_completed)
         VALUES (?, 'real', 'Fixture Sari-Sari Store', 'Purok 1, Synthetic Barangay', 'unconfirmed',
           'not_activated', 'PHP', 'Asia/Manila', 5, ?, 1)`,
      ).run(storeId, created);
      db.prepare(
        "INSERT INTO register (register_id, name, number, active) VALUES (?, 'Counter 1', 1, 1)",
      ).run(newUuidV7(Date.parse(created)));
      const insertUser = db.prepare(
        `INSERT INTO app_user (user_id, username, display_name, role, secret_kind, secret_hash, active,
           failed_count, locked_until_utc, created_utc, updated_utc)
         VALUES (@user_id, @username, @display_name, @role, @secret_kind, @secret_hash, @active,
           @failed_count, @locked_until_utc, @created_utc, @updated_utc)`,
      );
      for (const user of users) {
        // The synthetic secret is never stored: the placeholder marks the row as a fixture.
        const row: Record<string, unknown> = {
          ...user,
          secret_hash: `fixture-placeholder:${user.username}`,
        };
        delete row['syntheticSecret'];
        insertUser.run(row);
      }
      const insertAudit = db.prepare(
        `INSERT INTO audit_entry (seq, entry_id, at_utc, business_time, clock_anomaly, actor_user_id,
           approver_user_id, event, target, reason, result, op_id, detail_json, prev_hash, hash)
         VALUES (@seq, @entry_id, @at_utc, @business_time, @clock_anomaly, @actor_user_id,
           @approver_user_id, @event, @target, @reason, @result, @op_id, @detail_json, @prev_hash, @hash)`,
      );
      let prev = GENESIS_HASH;
      for (const row of generateAudit(options, users)) {
        const hash = entryHash(prev, row);
        insertAudit.run({ ...row, prev_hash: prev, hash });
        prev = hash;
        audit++;
      }
    })();
    return { storeId, users: users.length, audit };
  } finally {
    db.close();
  }
}
