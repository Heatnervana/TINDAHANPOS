// The migration list (research R-3). Add new files at the end; never edit or reorder shipped ones.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- ambient `?raw` declaration must reach every program that compiles this file
/// <reference path="./raw.d.ts" />
import { createHash } from 'node:crypto';
import foundation from '../migrations/0001_foundation.sql?raw';
import operationActor from '../migrations/0002_operation_actor.sql?raw';
import auditHead from '../migrations/0003_audit_head.sql?raw';
import firstSale from '../migrations/0004_first_sale.sql?raw';

export interface Migration {
  version: number;
  name: string;
  sql: string;
  /** SHA-256 of the SQL text with LF line endings. */
  checksum: string;
}

function migration(version: number, name: string, sql: string): Migration {
  const normalized = sql.replace(/\r\n/g, '\n');
  return {
    version,
    name,
    sql: normalized,
    checksum: createHash('sha256').update(normalized).digest('hex'),
  };
}

export const MIGRATIONS: readonly Migration[] = Object.freeze([
  migration(1, '0001_foundation.sql', foundation),
  migration(2, '0002_operation_actor.sql', operationActor),
  migration(3, '0003_audit_head.sql', auditHead),
  migration(4, '0004_first_sale.sql', firstSale),
]);
