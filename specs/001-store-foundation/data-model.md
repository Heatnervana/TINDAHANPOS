# Data model: 001 Store Foundation

Phase 1 output of `/speckit-plan`. Storage is SQLite, one database file per store (ADR-0003). All IDs are UUIDv7 text unless noted. Times are `*_utc` (ISO-8601 UTC text) plus `business_date` (YYYY-MM-DD, Asia/Manila) where reporting needs it. No money fields exist in S1.

## Tables

### `store_meta` (exactly one row)
| Field | Type | Rules |
|---|---|---|
| store_id | TEXT PK | Generated at setup; immutable (FR-011) |
| kind | TEXT | `real` \| `training`; immutable (FR-012) |
| business_name | TEXT | 1–120 chars |
| trade_name | TEXT NULL | 0–120 chars (FIS-29, reserved) |
| address | TEXT | 1–300 chars |
| tin | TEXT NULL | Optional in S1; the format is validated in S2 after fiscal review |
| branch_code | TEXT NULL | 5 digits (FIS-02, reserved) |
| rdo_code | TEXT NULL | (FIS-29, reserved) |
| tax_registration | TEXT | `unconfirmed` in S1 (later `vat`, `non_vat`, …) |
| fiscal_status | TEXT | `not_activated` in S1. Activation is defined in S2/S5 and gates training (FR-012) |
| currency | TEXT | `PHP` |
| timezone | TEXT | `Asia/Manila` |
| idle_lock_minutes | INTEGER | 1–30, default 5 (FR-023) |
| created_utc | TEXT | |
| setup_completed | INTEGER | 0/1. The row is inserted only in the atomic setup transaction (FR-010) |

### `register`
| Field | Type | Rules |
|---|---|---|
| register_id | TEXT PK | |
| name | TEXT | 1–40 chars, unique |
| number | INTEGER | 1–99, unique |
| active | INTEGER | S1: exactly one active |

### `app_user`
| Field | Type | Rules |
|---|---|---|
| user_id | TEXT PK | |
| username | TEXT UNIQUE | 3–32 chars, `[a-z0-9._-]`, case-folded |
| display_name | TEXT | 1–60 chars |
| role | TEXT | `owner` \| `manager` \| `cashier` |
| secret_kind | TEXT | `password` (owner/manager) \| `pin` (cashier) (FR-021) |
| secret_hash | TEXT | scrypt encoded string with parameters (research.md R-5) |
| active | INTEGER | The last active owner cannot be deactivated or demoted (FR-024; enforced in the service + trigger) |
| failed_count | INTEGER | Consecutive failures |
| locked_until_utc | TEXT NULL | Progressive delay (FR-022), persisted |
| created_utc, updated_utc | TEXT | |

### `recovery_code`
| Field | Type | Rules |
|---|---|---|
| code_id | TEXT PK | |
| code_hash | TEXT | Slow hash; the plaintext is shown once only |
| issued_utc | TEXT | |
| consumed_utc | TEXT NULL | Exactly one unconsumed code at a time |
| failed_count, locked_until_utc | | Same delay policy as sign-in (AC-502) |

### `session` (persisted for audit and crash recovery; tokens live only in service memory)
| Field | Type | Rules |
|---|---|---|
| session_id | TEXT PK | |
| user_id | TEXT FK | |
| register_id | TEXT FK | |
| started_utc, ended_utc | TEXT | `ended_utc` set on sign-out, switch user, deactivation or app start (stale sessions closed) |
| end_reason | TEXT | `signout` \| `switch` \| `deactivated` \| `secret_reset` \| `restart` |

### `override_approval`
| Field | Type | Rules |
|---|---|---|
| approval_id | TEXT PK | |
| requester_user_id | TEXT FK | |
| approver_user_id | TEXT FK | role ∈ {owner, manager} and ≠ requester |
| operation | TEXT | The command type being authorized |
| target | TEXT | A canonical target key (e.g. `setting:idle_lock_minutes`) |
| request_hash | TEXT | Hash of the exact payload approved |
| reason | TEXT | ≥ 3 chars |
| expires_utc | TEXT | issued + 60 s |
| consumed_op_id | TEXT NULL UNIQUE | Set when used; a replay is refused (AC-303) |

### `audit_entry` (append-only; FR-030–FR-032)
| Field | Type | Rules |
|---|---|---|
| seq | INTEGER PK | Monotonic, no gaps |
| entry_id | TEXT UNIQUE | |
| at_utc | TEXT | PC clock |
| business_time | TEXT | Asia/Manila local timestamp |
| clock_anomaly | INTEGER | 1 when the wall-clock delta since the previous entry differs from the service's monotonic-clock delta by more than 5 min (only for entries in the same service run). This catches backward and forward jumps, not idle gaps (research R-11) |
| actor_user_id | TEXT NULL | NULL for system events |
| approver_user_id | TEXT NULL | |
| event | TEXT | A stable event code (see contracts/commands.md, "Audit event codes") |
| target | TEXT NULL | |
| reason | TEXT NULL | |
| result | TEXT | `ok` \| `denied` \| `failed` \| `cancelled` |
| op_id | TEXT NULL | Links to `operation_result` |
| detail_json | TEXT | Redacted; never secrets. For setting and user changes: `{before, after}` of the changed fields (FR-032) |
| prev_hash | TEXT | The previous entry's hash (genesis = 64 zeros) |
| hash | TEXT | SHA-256(prev_hash ‖ canonical JSON of the other fields) |

Triggers: `BEFORE UPDATE` and `BEFORE DELETE` → `RAISE(ABORT, 'audit is append-only')`.

### `audit_head` (migration 0003; Phase 6–7 code review)
One row (`id = 1`): `seq` and `hash` of the last audit entry. The trigger `audit_head_follow` moves it with every new entry; `audit_head_no_rewind` refuses an update that does not move it forward and `audit_head_no_delete` refuses a delete. `verifyChain` checks that the last entry is this head, so entries cut from the end of the history are found (the chain alone links each entry only to the one before it). Like the chain, it detects changes made with a database tool by someone who does not also rewrite the head; it is not a signature.

### `operation_result` (idempotency; architecture §4)
| Field | Type | Rules |
|---|---|---|
| op_id | TEXT PK | Client-generated UUIDv7 |
| type | TEXT | Command type |
| actor_user_id | TEXT NULL FK app_user | Who sent it (the signed-in user); null for commands sent without a session (sign-in, setup) and for rows stored before migration 0002. `op.status` answers only this user |
| request_hash | TEXT | SHA-256 of the canonical payload; a different hash for the same op_id → `OP_ID_CONFLICT` |
| status | TEXT | `ok` \| `rejected` |
| result_json | TEXT | The result returned on replay, minus secrets (contracts § Idempotency result redaction) |
| committed_at_utc | TEXT | |

Written in the same transaction as the command's effects. Rejections caused by validation are stored too, so a retry gets the same answer. Rows are retained for at least 90 days, and their purging is itself a migration-safe job (S4).

### `schema_migration`
| Field | Type | Rules |
|---|---|---|
| version | INTEGER PK | Matches `PRAGMA user_version` after the commit |
| name | TEXT | File name |
| checksum | TEXT | SHA-256 of the SQL file. A mismatch on start → recovery mode |
| applied_utc | TEXT | |
| app_version | TEXT | |
| snapshot_path | TEXT NULL | The pre-migration snapshot |

### `backup_record`
| Field | Type | Rules |
|---|---|---|
| backup_id | TEXT PK | |
| kind | TEXT | `manual` \| `pre_migration` (S4 adds `scheduled`) |
| path | TEXT | |
| size_bytes | INTEGER | |
| verified | INTEGER | The integrity check and table row counts match the source at the backup point |
| detail_json | TEXT | Counts per table (`manual`: `{ counts }`; `pre_migration`: `{ fromVersion, toVersion, counts }`) |
| created_utc | TEXT | |

## State transitions

```mermaid
stateDiagram-v2
  [*] --> NoStore
  NoStore --> SetupInProgress: choose "Set up my store"
  SetupInProgress --> NoStore: cancel / crash (nothing persisted)
  SetupInProgress --> Ready: atomic setup commit
  NoStore --> TrainingReady: choose training
  Ready --> Upgrading: older schema detected
  Upgrading --> Ready: migrate ok
  Upgrading --> UpgradeFailed: migrate failed or snapshot failed (data at old version, intact)
  UpgradeFailed --> Upgrading: retry after fixing cause
  Ready --> Recovery: integrity/readability failure
  Ready --> Refused: schema newer than app (downgrade)
  Refused --> [*]: install newer app
  Recovery --> Ready: issue resolved + restart
```

Session: `SignedOut → Active → Locked → Active | SignedOut`. A secret reset or deactivation goes from any state to `SignedOut`.

## Validation summary (enforced in the service, with schema-level CHECKs as a backstop)
Username format; role enum; secret kind matches role; PIN 4–6 digits; password ≥ 8 chars and not equal to the username; idle lock 1–30; approver ≠ requester; at least one active owner.
