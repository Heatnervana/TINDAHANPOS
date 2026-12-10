# Research: 001 Store Foundation

Phase 0 output of `/speckit-plan`. The stack evidence is in [docs/research/stack-hardware-research.md](../../docs/research/stack-hardware-research.md) and [ADR-0001](../../docs/adr/0001-desktop-stack.md). Only S1-specific decisions are recorded here. Each item gives a **Decision**, plus a **Rationale** and **Alternatives** where there were real options. Decision IDs use the prefix `D-` in other documents (D-1 = R-1 here) to avoid clashing with the stack risks (RK-) and the release checks (REL-).

### R-1 Service host process
- **Decision**: the core service runs in an Electron `utilityProcess` and owns the single SQLite writer connection. The renderer talks to it through main-brokered `MessagePort`s carrying the command envelope.
- **Rationale**: keeps DB work off the UI and main lifecycle, isolates crashes, and is plain Node so it is reusable for the LAN host (ADR-0005).
- **Alternatives**: DB in main (simpler, but blocks lifecycle work; this is the fallback if SPK-05 fails); `worker_thread` (no crash isolation).

### R-2 Durability settings
- **Decision**: `journal_mode=WAL`, `synchronous=FULL`, `foreign_keys=ON`, `busy_timeout=5000`, writes in `BEGIN IMMEDIATE`.
- **Rationale**: FULL is the documented ACID setting in WAL. NORMAL can lose acknowledged commits on power loss, and PH brownouts are common.
- **Alternatives**: NORMAL (rejected for any money/audit data). The cost is measured in SPK-03.

### R-3 Migrations
- **Decision**: numbered forward-only `NNNN_name.sql` files in `packages/store-sqlite/migrations`. Their SHA-256 is recorded in `schema_migration`, and `PRAGMA user_version` is the version. All pending migrations run in **one** transaction after a verified `db.backup()` snapshot. A downgrade (`user_version` greater than known) is refused.
- **Rationale**: SQLite DDL is transactional, so a failure rolls back completely (AC-602). The snapshot covers bugs that commit wrong data.
- **Alternatives**: ORM migrations (hide SQL from review; rejected); down-migrations (untested in practice; recovery uses the snapshot instead).

### R-4 Atomic first-run setup
- **Decision**: setup builds the DB in `…\stores\.pending-<uuid>\store.db`, writes all rows in one transaction, closes it, then atomically renames the folder to `<storeId>` and finally updates `config\machine.json` with a write-temp-then-rename. On start, leftover `.pending-*` folders are deleted.
- **Rationale**: AC-103 says there is never a half-created store, even if power is lost between the DB commit and the config write.
- **Implementation note (T030, 2026-12-10)**: the folder is built and renamed by `buildStore` (`packages/service/src/commands/build-store.ts`), shared with the training store. `machine.json` lives in `config\` and is the commit point. A crash after the rename but before `machine.json` leaves a complete store that nothing names: it is **kept, never deleted** (deleting a complete store on a guess is worse than an unused folder), and setup starts again. The fault harness (T027) checks that every folder under a final name is complete.

### R-5 Secret hashing
- **Decision**: `scrypt` from `node:crypto` (N=2^15, r=8, p=1, 16-byte salt, 32-byte key; parameters stored in the encoded hash so they can be raised later). Compare in constant time.
- **Rationale**: no extra native module (Argon2 would add one). It is adequate for local passwords.
- **Note**: a 4–6 digit PIN cannot resist offline brute force by someone who copies the DB. PINs protect only through the service's rate limit. This is accepted for cashier convenience, and it is why money-moving overrides require a manager **password**.

### R-6 Sessions and tokens
- **Decision**: 256-bit random session tokens held only in service memory, bound to the renderer's `webContents` id, and never persisted. A service restart ends all sessions (end_reason `restart`). The idle timer runs in the service, and renderer activity sends throttled `session.touch` heartbeats (at most 1 per 15 s), so a frozen renderer still locks.
- **Alternatives**: JWT (unnecessary locally; replay risk).

### R-7 Audit tamper-evidence
- **Decision**: SHA-256 hash chain over the canonical JSON (sorted keys, no whitespace), with append-only triggers. Verification runs at startup (incrementally from the last verified seq) and in full on demand.
- **Rationale**: FR-031. Full prevention is impossible against someone holding the file, and the plan does not claim it.

### R-8 Single instance across Windows sessions
- **Decision**: Electron `requestSingleInstanceLock()` (covers one Windows user session) **plus** a machine-wide exclusive lock file `%PROGRAMDATA%\TindahanPOS\instance.lock`, which covers other Windows users, holding the PID, Windows user and start time. It is opened with an exclusive share mode and released by the OS when the process dies.
- **Rationale**: AC-605 covers a second *Windows user*, which the Electron lock alone does not.
- **Implementation note (2026-12-10, Phase 2)**: Node cannot open a file with an exclusive share mode, and an SQLite file lock was not honored on the dev PC when its holder was a Node child process with an IPC channel. So the machine-wide lock is a named pipe derived from the data folder, owned by the service; pipe names are machine-wide and the OS removes the pipe when the process dies. `instance.lock` keeps the holder record (PID, Windows user, start time). The behavior required here is unchanged. Evidence: [evidence/phase2.md](evidence/phase2.md).

### R-9 Disk margins
- **Decision**: check free space on the data volume at start and before every write command, with a cached reading (≤ 10 s old). Warning below max(500 MB, 3 × DB size); critical below max(100 MB, 1.2 × DB size). Both are configurable in `machine.json`. **Before a migration snapshot**, require free space ≥ 2.2 × DB size. Otherwise go to `UpgradeFailed` with "Free up X MB, then restart". Data stays at the old version.

### R-10 Backup verification
- **Decision**: `db.backup()` (not `VACUUM INTO`, for consistency with snapshots; ADR-0001 amended) to `<dest>\.<name>.partial`, then open read-only: `integrity_check` = ok, and the row counts per table equal the counts captured in the same read transaction as the backup start. Then fsync and rename to the final `<store>-<yyyyMMdd-HHmm>.posbak`. On any failure the partial file is deleted.

### R-11 Clock anomalies
- **Decision**: audit `seq` is the order of record. Within one service run, compare the wall-clock delta with the monotonic-clock delta (`process.hrtime`) since the previous entry. A divergence over 5 min sets `clock_anomaly=1`, adds a `clock.anomaly` event and shows a banner. At service start, a wall clock earlier than the last stored `at_utc` is also an anomaly. Idle gaps are never anomalies. The business date is not changed retroactively.

### R-12 Training store isolation
- **Decision**: a separate root `…\training\<id>\`, `kind=training` immutable in `store_meta`, a banner rendered from `app.status`. Every export/backup file of a training store is named `TRAINING-…`, and its header carries the kind, so a restore (S4) refuses to treat it as real.

### R-13 Logging
- **Decision**: JSON lines, daily files, 14-day retention, with a redaction allow-list (fields logged by name only). Payload bodies are never logged. The `opId` is logged on every command line.

### R-14 Machine audit file
- **Decision**: `%PROGRAMDATA%\TindahanPOS\machine-audit.log` is an append-only, never-rotated JSON-lines file, hash-chained like `audit_entry`. It holds events that cannot be written to a store DB: recovery-mode actions and service restarts before the DB opens.

All NEEDS CLARIFICATION items: none remain for S1.
