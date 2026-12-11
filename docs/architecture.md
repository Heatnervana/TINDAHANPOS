# Architecture: TindahanPOS

Status: **Proposed, for owner review** · 2026-12-10 · Decisions live in [adr/](adr/). This document describes the structure those decisions produce. Stack versions and the evidence behind them are in [ADR-0001](adr/0001-desktop-stack.md) and [research/stack-hardware-research.md](research/stack-hardware-research.md).

## 1. Goals that drive the design

1. Trade offline on one Windows PC, with exact money and no duplicate or lost sales (constitution I, IV).
2. Keep business logic independent of Electron, so a future store host can serve the same commands over the LAN (CR-04).
3. Use a trusted boundary: the UI is untrusted, and all validation and authorization happen in the service (constitution II).
4. Make it installable and recoverable by a non-technical merchant (CR-02).

## 2. Process and trust boundaries

```mermaid
flowchart TB
  subgraph R["Renderer (sandboxed, contextIsolation, no Node)"]
    UI[React UI · interaction state · cart draft]
  end
  subgraph P["Preload (narrow bridge)"]
    BR["pos.invoke(type, payload, opId) · pos.on(event)"]
  end
  subgraph M["Main process (trusted)"]
    LC[App lifecycle · single-instance lock · windows]
    RT[IPC router: sender check · size limit · envelope]
    OS[OS integration: dialogs · spooler · shell]
  end
  subgraph S["Core service (utilityProcess, plain Node, no Electron imports)"]
    H[Command handlers: validate → authorize → execute → audit]
    D[Domain: money · quantity · rules · state machines]
    J[Jobs: backup · integrity · print queue · reports]
  end
  subgraph A["Adapters"]
    DB[(SQLite store.db · WAL)]
    PR[Printer adapter]
    FS[Backup / snapshot files]
    CLK[Clock · ID generator]
  end
  UI --> BR --> RT --> H
  H --> D
  H --> DB
  J --> DB
  J --> PR
  J --> FS
  H --> CLK
  OS -. print bytes .- PR
```

| Layer | Owns | Must not |
|---|---|---|
| Renderer | Screens, focus, keyboard and scanner input handling, unsaved cart draft (mirrored to the service on every change; see §6) | Touch Node, the filesystem or the DB; decide permissions; compute authoritative totals |
| Preload | A frozen API exposing `invoke` for **allow-listed command types**, `on` for allow-listed events, and `pickFolder()` (Phase 7: the main process opens the Windows folder picker for the trusted window and returns only the chosen path; the service still checks and writes the file) | Expose `ipcRenderer`, generic channels or Node objects |
| Main | Lifecycle, window and navigation policy, IPC sender validation (app origin and top frame only), routing to the service, OS dialogs, raw spooler access if it must be native | Business rules, SQL |
| Core service | Command execution, sessions, authorization, transactions, idempotency, audit, background jobs | Import `electron`. It runs under `utilityProcess` today and under a plain Node host for LAN mode later |
| Adapters | SQLite access and migrations, printing, files, time | Business decisions |

**Security baseline** (verified in S1 tests): `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`; strict CSP with no remote origins; app served from a custom `app://` protocol or file with navigation and `window.open` denied; `will-navigate`/`setWindowOpenHandler` locked down; permission requests denied by default; Electron fuses set (RunAsNode off, NodeOptions off, cookie encryption on, ASAR integrity on, only-load-from-ASAR on); IPC payload size cap; every payload is schema-validated in the service, not in the renderer.

## 3. Repository structure (proposed)

```text
apps/desktop/            Electron app: main/, preload/, renderer/ (React), packaging config
packages/contracts/      Command/event schemas (zod), result types, error codes. Shared by all
packages/domain/         Pure TypeScript: money, quantity, tax/discount calc, state machines. No I/O
packages/service/        Command handlers, authorization, sessions, idempotency, audit, jobs. Ports only
packages/store-sqlite/   SQLite adapter, migrations/*.sql, snapshot/backup, integrity checks
packages/devices/        Printer (ESC/POS render + spooler port), scanner helpers. Added in S2
tests/e2e/               Packaged-app tests (Playwright for Electron)
tools/                   Fault-injection harness, synthetic data generator, support scripts
```
npm workspaces (pnpm is not installed; adding it is optional). One lockfile, owned by the coordinator.

## 4. Command contract

Every business operation is a typed command sent through one envelope. The same envelope will travel over the LAN later.

```text
Request  { opId: UUIDv7, type: "user.create", v: 1, session: token, payload: {...} }
Response { opId, status: "ok" | "rejected" | "error", result?, error?: { code, message, retryable } }
```

- `opId` is created by the client **once per user intent**, and reused on every retry (double click, timeout, reconnect).
- Commands that write store their outcome in `operation_result(op_id PK, type, request_hash, status, result_json, committed_at_utc)` **inside the same transaction** as their effects. A replay with the same `opId` and the same request hash returns the stored result. The same `opId` with a different hash is refused with `OP_ID_CONFLICT`.
- Read-only queries carry no `opId`.
- `rejected` covers validation and permission failures, with a stable `code` such as `PERMISSION_DENIED`, `VALIDATION`, `STALE_VERSION` or `DISK_CRITICAL`. `error` covers unexpected failures. When the client cannot tell whether a write committed, it calls `op.status(opId)` (see §6).

S1 command list: [specs/001-store-foundation/contracts/commands.md](../specs/001-store-foundation/contracts/commands.md).

## 5. Data model principles

- **Money**: integer centavos (`INTEGER`). The service asserts `Number.isSafeInteger` and per-field bounds; for example, the line total is capped at ₱10,000,000.00. No floating point anywhere money is computed.
- **Quantity**: integer milli-units (1 piece = 1000; 0.250 kg = 250). Unit conversions are stored as integer factors, for example 1 pack = 20 pieces.
- **Rounding**: one shared domain function, half away from zero to the centavo. **Where** rounding happens (per line vs per invoice, VAT extraction) is defined in the S2 spec after fiscal review. A property-based test suite pins it.
- **Snapshots**: sale lines copy the name, unit, unit price, discounts and tax at sale time. Catalog changes never rewrite history.
- **Immutability**: financial and audit tables reject `UPDATE`/`DELETE` through SQLite triggers. Corrections are new linked records (void, return, refund, adjustment).
- **Audit chain**: `audit_entry(seq, …, prev_hash, hash)` with `hash = SHA-256(prev_hash ‖ canonical(entry))`. It is checked at startup and on demand. This makes tampering *evident* but cannot make it impossible for someone with file access. Periodic chain-head values printed on shift/day summaries give an external anchor.
- **Time**: store UTC instant plus the Asia/Manila business date. The business date of a sale is the business date of its open shift (S2), not the wall clock at commit.
- **IDs**: UUIDv7 for records; human document numbers (invoice series) are allocated separately in S2 under fiscal rules.
- **Fiscal structures to reserve room for in S2** (candidates from [fiscal research](research/ph-fiscal-research.md), not yet requirements):
  - a gap-free, at least 6-digit invoice series per register and document type, allocated inside the sale transaction (FIS-08);
  - a non-resettable grand total with reset and Z counters (FIS-09);
  - X/Z readings that close the business date (FIS-10);
  - a daily e-journal `.txt` derived from committed documents (FIS-11);
  - REPRINT marking (FIS-14);
  - supplementary void/return documents (FIS-15);
  - an e-invoice JSON export queue for a later wave (FIS-24).

  The S1 audit history is the base for the required activity log (FIS-12).

## 6. Transactions, idempotency and failure flows

### 6.1 Sale commit (designed now, built in S2)

```mermaid
sequenceDiagram
  participant UI as Renderer
  participant SV as Core service
  participant DB as SQLite
  participant PQ as Print queue
  UI->>UI: Tender confirmed → opId already assigned to this cart
  UI->>SV: sale.complete(opId, cartSnapshot, tenders)
  SV->>DB: BEGIN IMMEDIATE
  SV->>DB: op exists? → return stored result (idempotent replay)
  SV->>DB: re-price & validate cart server-side, check shift open, permissions
  SV->>DB: INSERT sale, lines, tenders, stock moves, cash move, doc number, print_job(pending), audit, operation_result
  SV->>DB: COMMIT (synchronous=FULL)
  SV-->>UI: ok {saleId, docNo, change}
  SV->>PQ: wake
  PQ->>PQ: render ESC/POS from committed rows → spool
  PQ->>DB: print_job → printed | failed(reason)
  Note over UI,PQ: Print failure never rolls back the sale. UI offers "Reprint" (marked REPRINT #n)
```

| Failure | Behavior |
|---|---|
| Double click / retry | Same `opId` → stored result. No second sale |
| Renderer crash or reload after send | The cart draft (persisted in the service as `cart_draft`) is restored. If the `opId` committed, the UI shows the completed sale; otherwise it shows the cart |
| Service crash before COMMIT | SQLite rolls back. The client retries with the same `opId`, or checks `op.status` |
| Service crash after COMMIT, before reply | `op.status(opId)` returns the committed result on restart |
| Power loss | WAL + `synchronous=FULL`: committed transactions survive; uncommitted ones vanish. Startup runs integrity and resumes the print queue |
| Disk critical | Commands that write are refused before BEGIN with `DISK_CRITICAL`; the cart is kept |
| DB locked (backup running) | Backup uses the online backup API in steps, and writers get a `busy_timeout`. No user-visible lock under normal load |
| External payment (future) | A separate state machine: `pending → confirmed | failed | unknown`. The sale stays pending until reconciliation (constitution IV). Never inside the DB transaction |

### 6.2 Startup sequence (S1)

Acquire the single-instance lock → resolve the data folder → check free space → open the DB read-only → integrity check, schema version and audit-chain check → if the schema is older: snapshot → verify snapshot → migrate in one transaction → reopen read-write → resume jobs. Outcomes: unreadable or integrity failure → **recovery mode** (diagnostics and export only); schema newer than the app → **refused**; migration or snapshot failure → **upgrade failed** (data at the old version); low disk → warning or critical banner. See the spec 001 data-model state diagram.

As built (T048, `packages/service/src/startup.ts`): after the lock, `service.restarted` goes to `machine-audit.log`. The service posts `ready` before the store opens, so windows connect at once and see `starting` while the checks and any upgrade run (other requests wait). The store file must exist, and a write probe in its folder plus an open-for-write of the file must succeed (else recovery, `unwritable`, or `busy` when another program holds it). The read-only open runs `quick_check` (research: `integrity_check` is kept for copies and upgrades). The migration ledger is checked without writing (`checkLedger`): newer → refused, changed checksum → recovery, no ledger → recovery (`unreadable`). A real store at version 0 is an empty or foreign file and is never migrated (`unreadable`). store_meta must name one store of the right kind with the id machine.json expects (else `storeMismatch`), all before anything is written. The audit chain is verified (a failure is logged; the owner warning and event are AC-403, US4). Only when an upgrade is due: free space ≥ the snapshot + the critical margin + room for the migration's writes (never below 2.2 × the store; shared with the disk monitor), else upgrade failed with the shortfall; then `integrity_check` + `foreign_key_check`; then the snapshot (`db.backup()` to a hidden `.partial`, verified, fsynced, renamed). Unrecorded snapshots from earlier failed attempts at an upgrade from the same version are then removed (no pile-up). The migration transaction also writes `schema_migration.snapshot_path`, the `backup_record` row and the `schema.upgraded` audit entry, so a failure leaves the data at the old version (closing may merge a WAL left by the last run into the file; every outcome decided before the migration leaves the file and WAL byte-identical). Old snapshots are pruned (keep 3, newest by version then time, never the one just taken) only after the commit. Recovery, refused and upgrade-failed outcomes are written to `machine-audit.log` (`recovery_mode.entered` / `schema.upgrade_failed`) and reported in `app.status.problem`, with the error's name and code in the log and the machine audit (never in `app.status`). `machine-audit.log` verification reports torn lines separately and checks the chain across them. Training stores are disposable and migrate without a snapshot.

## 7. Storage layout

```text
%PROGRAMDATA%\TindahanPOS\
  stores\<storeId>\store.db (+ -wal, -shm)
  stores\<storeId>\snapshots\pre-migration-<from>-<to>-<ts>.db
  stores\<storeId>\backups\           (local rotation, S4)
  training\<id>\store.db
  logs\app-YYYY-MM-DD.log             (rotated 14 days, no secrets)
  machine-audit.log                   (append-only, hash-chained, never rotated; recovery-mode and pre-open events)
  instance.lock                       (machine-wide single-instance lock)
  config\machine.json                 (active store id, device settings)
```
The installer creates the root folder with modify rights for local Users. **Encryption at rest is not in release 1** (ADR-0003). Protection relies on Windows accounts and physical security. Backups leaving the PC get optional passphrase encryption, decided in S4.

## 8. Future LAN mode (S6), boundary kept now

- **One store host** (one PC) runs the core service under a Node host and owns `store.db` on its **local disk**. Tills **never** open the SQLite file over SMB/NAS or a sync folder.
- **Transport**: HTTPS/WebSocket on the LAN, with the host's self-signed certificate pinned during **pairing**. Pairing uses a short one-time code shown on the host and entered on the till, and registers a till identity and key.
- **Authorization**: the same session and permission model; the till identity is an additional check.
- **Compatibility**: clients send `protocolVersion`, and the host refuses incompatible clients with an "update this till" message.
- **Concurrency**: the host serializes writes (one SQLite writer). Stock goes negative per policy (PD-06). Document numbers are allocated per register series on the host.
- **Failure**: *internet loss has no effect*. *Host/LAN loss*: the till keeps the cart, stops shared checkout, and shows "Store host unreachable". After reconnecting it calls `op.status(opId)` for any in-flight command before allowing new sales.
- **Out of scope**: independent offline tills that later merge transactions are a separate feature with its own conflict model.
- **Standalone → LAN migration**: choose the host PC; on the old PC close the shift and run "Prepare to move"; this freezes writes and takes a verified backup; restore it on the host; compare counts, money totals per business day, and the audit chain head; enroll tills; the old PC's store is marked *retired* and opens read-only.

## 9. Observability and support

Structured JSON logs carry `opId`, command type and duration, with no payload secrets. Diagnostics run integrity, chain, schema, free space and the last backup. The support bundle is redacted, as in spec 001 FR-051.

## 10. Open architecture items

| ID | Item | Resolve by |
|---|---|---|
| OA-1 | Printing route: koffi→winspool vs a small signed helper EXE | SPK-06 (with SPK-07, SPK-08, SPK-10) |
| OA-2 | Core service in a `utilityProcess` vs main + worker: responsiveness and crash isolation | SPK-05 |
| OA-3 | Backup encryption for off-PC copies | S4 design |
| OA-4 | Fiscal document numbering model (per register series, resets, voided numbers) | Fiscal review → S2 spec |
| OA-5 | Duplicate-till detection when a DB is copied to a second PC | S4/S6 |
