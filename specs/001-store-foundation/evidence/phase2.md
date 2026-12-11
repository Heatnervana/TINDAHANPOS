# Evidence: Phase 2 (Foundational), tasks T011–T025

Date: 2026-12-10. Dev PC: Windows 10 Pro 22H2 (19045), Node 24.18.0, npm 11, Electron 45.7.0.
All data is synthetic (temporary folders, generated ids). No secrets.

## Checkpoint

> T011–T014 green, and the app opens an empty window that reaches the service through `app.status`.

**Met.** The e2e test `Phase 2 checkpoint: the window reaches the core service through app.status`
passes. The window shows "No store set up yet" from `{ mode: 'noStore' }`, which the utilityProcess
service returned over its MessagePort.

## Checks run

| Check | Command | Result |
|---|---|---|
| Type check (TS 7), lint, format, unit and integration tests | `npm run verify` | exit 0. 14 test files, **97 tests passed** (87 at b173f4e, now 6b1ab73†, + 10 review-fix tests) |
| Build | `npm run build` | OK: `out/main/index.js`, `out/main/service.js`, `out/preload/index.cjs` (4.5 kB, no zod), renderer |
| E2E (unpackaged build, temporary data folder) | `npm run e2e` | **5 passed** |
| Installer | `npm run dist` | OK: `TindahanPOS-Setup-0.1.0.exe` is 122,402,328 bytes. Only `better-sqlite3/prebuilds/win32-x64.node` is unpacked from the asar |

**Test-first record (corrected after review):**
- **Seen failing first:** T011–T014 plus the domain, migrate, disk and log tests were written before
  their modules existed and were run red before implementation. The same holds for the review-fix
  tests below.
- **Written together with their code:** `host.test.ts` and `instance-lock.test.ts`. They were proved
  able to fail afterwards by deliberately breaking the code (see "Red-runs" below).

Each layer was then implemented until its tests passed: domain → contracts → store-sqlite → service →
desktop.

**Red-runs (2026-12-10):** the code was deliberately broken, the tests were run, and the code was
restored.

| Deliberate fault | Tests that failed |
|---|---|
| Instance lock: every holder gets a unique pipe name (no exclusivity) | 4: three `instance-lock.test.ts` cases + `host.test.ts` ALREADY_RUNNING |
| Host: `app.status` says `ready`; size cap disabled; lock result ignored | 3: noStore, oversize/unknown/no-store refusals, ALREADY_RUNNING |

All 32 service tests pass again after restoring the code.

## Tests by task

| Task | Test file | What it proves |
|---|---|---|
| T011 | `packages/contracts/test/commands.test.ts` | The zod catalogue equals the commands, kinds (W/R/R*), rejection codes and audit codes **parsed from contracts/commands.md**; envelope rules (opId required on writes, refused on queries, UUIDv7, strict fields, `v: 1`); payload rules from the data-model validation summary |
| T012 | `packages/store-sqlite/test/pragmas-triggers.test.ts` | WAL, `synchronous=FULL`, `foreign_keys`, `busy_timeout=5000`; read-only open; UPDATE/DELETE on `audit_entry` abort; unknown event codes and results refused; `operation_result.op_id` unique; one `store_meta` row with immutable id/kind; last active owner protected (FR-024); one open recovery code; one active register |
| T013 | `packages/service/test/idempotency.test.ts` | Replay returns the stored result with no second effect or audit entry; same opId + different payload → `OP_ID_CONFLICT`; validation rejections are stored and replayed; a handler rejection rolls back its effects but keeps the rejection; an unexpected failure commits nothing and can be retried; secrets are redacted in the stored result; payload values with no canonical form (undefined, NaN, Date) are a non-stored `VALIDATION`; `DISK_CRITICAL` is refused before BEGIN and not stored; `op.status` known and unknown |
| T014 | `packages/store-sqlite/test/audit-chain.test.ts` | Genesis = 64 zeros; `hash = SHA-256(prev_hash ‖ canonical JSON)`; incremental verify; an edit outside the app is detected **at the edited seq**; a deleted row is detected as a gap; the chain continues across restarts; clock anomaly (R-11) is flagged and recorded as `clock.anomaly` |
| T015 (support) | `packages/domain/test/canonical.test.ts` | Canonical JSON (sorted keys, no whitespace, refuses undefined/NaN/Infinity/Date/BigInt); Manila time is UTC+08:00 |
| T018 | `packages/store-sqlite/test/migrate.test.ts` | Ledger with checksums; re-run is a no-op; newer schema → `DOWNGRADE_REFUSED` (FR-042); edited migration → checksum error; a failing migration rolls back **all** pending migrations (AC-602); the snapshot hook runs once, before applying |
| T021 | `packages/service/test/host.test.ts` | Over real MessagePorts: init → ready; `app.status` → `noStore`; `disk.state` event on connect; unknown command, >64 KiB request and store commands without a store are refused; a second host on the same data folder → `ALREADY_RUNNING`; one log line per command with the opId and no payload values |
| T022 (R-8) | `packages/service/test/instance-lock.test.ts` | One holder per data folder; another process (including one with an IPC channel) is refused; the lock frees when the holder is killed |
| T024 | `packages/service/test/disk.test.ts` | Warning below max(500 MB, 3×DB), critical below max(100 MB, 1.2×DB), retryable `DISK_CRITICAL`, cached reading ≤ 10 s, snapshot needs 2.2×DB |
| T025 | `packages/service/test/log.test.ts` | One JSON object per line, file per Manila day; only allow-listed primitive fields; others listed under `redacted`; files 14+ days old deleted, other files kept |
| T022/T023 | `tests/e2e/specs/shell.spec.ts` | app:// scheme, no Node in the renderer, frozen bridge with exactly `build`, `invoke`, `on`; checkpoint; the bridge refuses unknown commands, writes without opId, oversize requests and unknown events; a second launch exits 0 and the first keeps working; **the service is restarted after it is killed and the window reconnects** |

## Review fixes (code review of b173f4e, now 6b1ab73†, 2026-12-10)

| # | Finding | Fix | Test (failed first, then passed) |
|---|---|---|---|
| 1 | Log retention applied only at service start | Prune again whenever the Manila date changes | `log.test.ts` prunes on date change |
| 2 | A write's live result could differ from its replay | The live result is the JSON form of what is stored | `idempotency.test.ts` live equals replay (`undefined`, `Date`, undefined fields) |
| 3 | Any renderer-supplied `opId` string was logged | Only a valid UUIDv7 is logged | `host.test.ts` non-UUID opId not logged |
| 4 | A log-folder error stopped the service | The Logger never throws (mkdir, readdir, rm guarded) | `log.test.ts` folder blocked by a file |
| 5 | Service crashes left no trace | Uncaught errors are logged as `fatal` before exit 70. Service stderr goes to `logs/service-stderr.log`, capped at 1 MB per run | `host.test.ts` `logFatal`. **Not automated:** the stderr capture in main (no test forces a pre-logger crash) |
| 6 | Instance lock keyed by path spelling | Key = real path (`realpathSync.native`), lowercased | `instance-lock.test.ts` junction, case, trailing slash |
| 7 | `verifyChain` hashed `SELECT *` | A fixed, exported `AUDIT_HASHED_COLUMNS`, checked at compile time against the row type | `audit-chain.test.ts` verifies after `ALTER TABLE ... ADD COLUMN` |
| 8 | Missing ledger threw a raw SQLite error | `MigrationError('LEDGER_MISSING')` | `migrate.test.ts` ledger dropped |
| 9 | UUIDv7 time stayed pinned after a clock correction | A backward step over 5 min follows the clock again | `commands.test.ts` small steps stay ordered; large correction follows the clock |
| 10 | This file overstated test-first | Corrected above, with red-runs | — |

## Design notes and deviations (for review)

1. **IPC router = MessagePort broker (T022, research R-1).** Main checks the sender before it hands
   out a port: our window, its top frame, showing `app://bundle/` (or the dev URL when unpackaged).
   Commands then go straight from the preload to the service, so main never sees business data. The
   payload cap (64 KiB) and the allow-list are enforced in the preload and again in the service host.
   `contracts/commands.md` was updated to say so: it used to say "refused in the main process".
2. **Fuses (T022).** These are set by electron-builder's built-in `electronFuses` at packaging time
   (Phase 1, [setup.md](setup.md)), not by a custom `afterPack` script. The effect is the same.
3. **Machine-wide instance lock (research R-8).** This is a named pipe
   `\\.\pipe\TindahanPOS-instance-<hash of data folder>`, owned by the service, plus
   `<dataDir>\instance.lock` holding the holder record (PID, Windows user, start time).
   - **Why not a file lock:** Node cannot open a file with an exclusive Windows share mode. An SQLite
     exclusive lock was tried first, and the probe below showed it is not honored on this PC when the
     holder is a Node child process with an IPC channel.
   - **Status:** the pipe works in every case tested. A second **Windows user** (AC-605) still has to
     be tried on ENV-A.
4. **`app.status` is minimal (T032 owns the full version).** It returns `noStore` plus the disk state.
   If `machine.json` exists it answers `SERVICE_UNAVAILABLE`, because opening a store is T048.
5. **Bus.** The authorization step is the handler's job until sessions exist (T035+).
   - A rejection marked retryable (for example `DISK_CRITICAL`) is not stored. Any other rejection is
     stored, so a retry gets the same answer.
   - Unexpected errors commit nothing and return a retryable `INTERNAL`.
6. **Contract additions in commands.md:**
   - a table of envelope and service codes (`UNKNOWN_COMMAND`, `PAYLOAD_TOO_LARGE`,
     `NOT_ALLOWED_IN_MODE`, `SERVICE_UNAVAILABLE`, `INTERNAL`, plus the existing `VALIDATION`,
     `OP_ID_CONFLICT`, `DISK_CRITICAL` and `STALE_VERSION`);
   - `op.status` returns `{ known: true, response }` when the opId is known.

## Finding: SQLite cross-process locks and Node IPC children (dev PC)

Raw probes were run from Git Bash and PowerShell, scripts in the session scratchpad. Each row shows the
holder process, then what a second process got when it tried to take the same lock.

| Holder | Lock | Second process result |
|---|---|---|
| plain `node` (spawn, no IPC) | `BEGIN EXCLUSIVE` (locking_mode EXCLUSIVE) | `SQLITE_BUSY` ✅ |
| `node` child **with an IPC channel** (fork, or spawn + `'ipc'`) | same | **got the lock** ❌ (parent and unrelated processes alike) |
| plain `node` | WAL `BEGIN IMMEDIATE` | `SQLITE_BUSY` ✅ |
| `node` child with an IPC channel | WAL `BEGIN IMMEDIATE` | **got the lock** ❌ |
| **Electron `utilityProcess`** (the production service shape) | WAL `BEGIN IMMEDIATE` | `SQLITE_BUSY` ✅ |

**What this means:**
- The production service is not affected.
- The root cause is unknown. It may come from this PC's sandboxed tool environment.
- The named pipe never depends on SQLite locks, so the instance lock is not affected.

**Action:** the fault-injection tests (T027, T027a) must not rely on SQLite locks between Node child
processes, and the clean-VM runs (T001–T003) should repeat this probe.

## Packaging

- The first `npm run dist` packaged all of better-sqlite3 (130 MB installer, including 10 MB of C
  sources and 17 MB of other-platform prebuilds).
- `electron-builder.yml` now excludes those, keeping only `prebuilds/win32-x64.node`. After the
  rebuild the installer is 122,402,328 bytes.
- The packaged app was not launched in this phase: its data folder would be the real
  `%PROGRAMDATA%\TindahanPOS`, and Playwright cannot drive the fused build. Electron loading the module
  is covered by the e2e runs against the unpackaged build. The packaged check belongs with T009's
  elevated install.
- **Open:** ADR-0001 amendment 4 (a sha256 manifest of unpacked `.node` files, checked before
  `require`) has no task in tasks.md yet (see docs/handoff.md).

† 2026-12-11: the commit author email was rewritten to the GitHub noreply address before the first push. The code is unchanged, but the commit IDs changed; the new ID follows each old one.
