# Evidence: Phase 5, US6 "Data safety" (T043–T051, T050a)

Date: 2026-12-10 · Machine: owner's dev PC (Windows 10 Pro 19045, Node 24.18, npm 11) · Data: synthetic only.
Scope: T043, T044, T045, T048, T049, T050, T050a, T051, and the automated parts of T046 and T047. **Not covered here (ENV-A):** T046 with a real second Windows user, T047's nearly-full VHD run, T052 (uninstall/reinstall, installer upgrade). Those tasks stay unticked.

## Checks run (final state)

| Check | Command | Result |
|---|---|---|
| Typecheck, lint, format, unit tests | `npm run verify` | exit 0 · 31 files · **269 tests passed, 25 todo** (228 before Phase 5) |
| E2E (real Electron app, unpackaged build) | `npm run e2e` | **18 passed** (5 shell + 3 US1 + 5 US2 + 2 US6 instance + 3 US6 startup) |
| Fault harnesses | `npm run fault` | exit 0 · **22 passed** in 356 s: setup (9) + user.create (6), as in Phase 4, + migration (7, below) |

## What was built

- **Startup sequence** (`packages/service/src/startup.ts`, T048; architecture §6.2 "As built"). In order: the store file exists → a write probe in its folder and an open-for-write of the file → read-only open → `quick_check` → migration ledger (`checkLedger`, new in store-sqlite, writes nothing) → audit-chain check → only if an upgrade is due: free space ≥ 2.2 × store, `integrity_check` + `foreign_key_check`, verified snapshot, migration. Every outcome other than `ready` leaves the store file byte-identical.
- **Snapshot** (`packages/store-sqlite/src/snapshot.ts`, T049): `db.backup()` to a hidden `.<name>.partial`, then `integrity_check`, `foreign_key_check`, the same `user_version` and the same row count in every table; then fsync and rename to `snapshots\pre-migration-<from>-<to>-<UTC stamp>.db`. Any failure removes the partial file; partials left by a crash are removed at the next start.
- **One transaction** (`migrate()` gained `snapshotPath` and `inTransaction`): the schema changes, `schema_migration.snapshot_path`, the `backup_record` row (kind `pre_migration`, `verified` 1, `detail_json` = version range and counts per table) and the `schema.upgraded` audit entry commit together. Old snapshots are pruned to the 3 newest only after the commit; the newest is never deleted, whatever the setting (FR-045).
- **Modes** (contract change, `contracts/commands.md`): `app.status.mode` gained `refused` (the data-model state for a store from a newer app; it was reported as `recovery` before), and `app.status.problem` says why no store is open (reason, store file, snapshot path, bytes to free, versions). A compile-time check keeps the service's modes and reasons equal to the contract's.
- **Host** (`host.ts`): opening a real store is async; requests that arrive meanwhile wait and are answered in order. A new store from setup still opens before the next request (no upgrade, so nothing waits). Training stores migrate in place without a snapshot (disposable).
- **machine-audit.log** (`packages/service/src/machine-audit.ts`, T051; R-14): `<data folder>\machine-audit.log`, JSON lines chained by SHA-256 like `audit_entry`, fsynced per entry, never rotated or rewritten. Written: `service.restarted` (after the instance lock), `recovery_mode.entered` (recovery and refused, with the reason) and `schema.upgrade_failed` (with the snapshot path). A line torn by a power cut stays as evidence and is reported by `verifyMachineAudit`; the next entry chains to the last complete one.
- **Screens** (T050, `features/startup/StoreProblem.tsx`): one screen per mode with what happened, "TindahanPOS did not change or delete anything in your store", numbered next steps per reason, the store file and safety-copy paths (selectable), and the app and data versions. No buttons: nothing can be done from here until restore (US5) exists.
- **Disk banner** (T050a, new task): AC-606 asks for a persistent warning, and no task covered the window side. A full-width banner on every screen: `warning-soft` when low, `danger-soft` "Saving is stopped…" when critical; driven by `app.status.diskState` and the `disk.state` event.
- **Fixture loader** (`tools/fixtures/load.ts`): builds a real store at a chosen schema version from the T010 synthetic dataset; the audit rows are chained with the production hash, users get a `fixture-placeholder:` secret hash.
- **e2e seam** (`apps/desktop/src/main/index.ts`): in an **unpackaged** build only, `TINDAHANPOS_FATAL_TO_STDERR=1` prints the fatal message instead of the modal box, which a test cannot dismiss. A packaged build always shows the box.

## Tests added

| File | Tests | Covers |
|---|---|---|
| `packages/store-sqlite/test/upgrade.test.ts` | 8 | T043 on the fixture (3 000 audit rows): v1 → latest keeps every row of every table (checksums over the v1 columns) and the chain (SC-005); a failing migration leaves the file byte-identical (AC-602); a newer store refused from a read-only connection, unchanged (AC-603); a changed checksum found before anything runs; `checkLedger` writes nothing; snapshot path and the caller's writes in the same transaction, and a throw there rolls everything back. T049: the snapshot is a verified copy with the same counts and no partial file; a failed snapshot leaves nothing under the final name |
| `packages/service/test/startup.test.ts` | 20 | T045/T048/T049 through `startStore`: upgrade with snapshot, `backup_record` (with counts), `snapshot_path`, one `schema.upgraded` entry, chain still valid; no snapshot when already current; failed migration (byte-identical, snapshot named); not enough room (nothing written, exact shortfall); snapshot folder unusable; crash partials removed; refused (newer), recovery for changed checksum, not-a-database, a scrambled page, a read-only file, **a folder this Windows user may not write to (icacls deny)**, a missing file; retention keeps 3 and never the newest. Through the service host: v1 store upgraded and ready; recovery with reason and store file, commands gated, machine-audit entries; refused mode; unreadable machine.json; upgradeFailed with the snapshot in the machine audit; a store made by setup opens in the same turn |
| `packages/service/test/machine-audit.test.ts` | 4 | T051: chain across writer restarts, one file; an edited, removed or reordered entry found at the right line; a torn last line; a missing file is an empty log |
| `packages/service/test/disk-margins.test.ts` | 3 | T047 (stubbed free space) through the service host: critical at start is reported at once and setup creates nothing; warning is reported and writes still go through; when the disk fills while open, `auth.signIn` is refused with `DISK_CRITICAL` before it starts (no audit, session or op-result row), and the same request succeeds once space is back |
| `apps/desktop/src/renderer/features/startup/startup-screens.test.ts` | 5 | T050/T050a texts: the banner per state; every problem screen says nothing was changed; the failed upgrade names the kept version and the safety copy; MB to free rounded up; refused names both versions; damage says not to touch the file |
| `tools/fault/migrate.fault.ts` | 7 | T044 (below) |
| `tests/e2e/specs/us6-instance.spec.ts` | 2 | T046 (below) |
| `tests/e2e/specs/us6-startup.spec.ts` | 3 | T050 in the real app (below) |

Existing tests changed: `app-status.test.ts` (a newer store is now `refused` with reason `newerSchema`, was `recovery`). The e2e setup steps moved from `us2-accounts.spec.ts` to `tests/e2e/support/setup.ts`, unchanged.

## Test-first record
- `upgrade.test.ts`, `startup.test.ts` and `machine-audit.test.ts` were written before the code. Red run: **30 failed** (`MachineAuditLog is not a constructor`, `startStore is not a function`, `tableCounts is not a function`, …): 30 of the 32 tests in those files; the other 2 checked behaviour the existing code already had. That red run proves the tests ran, not that each one fails for its own reason.
- One test was wrong at first: the SC-005 test compared the row count of `schema_migration` too, which correctly grows by one per migration. Fixed in the test.
- Written **after** the code: `disk-margins.test.ts`, the renderer tests, the e2e specs, the fault harness, and the `backup_record.detail_json` counts check (added when the data model's "Counts per table" was found unmet).

## T044: migration interrupted (`npm run fault`)
A child process runs the startup sequence on a copy of a version-1 fixture store (5 000 audit rows) and is hard-killed (`SIGKILL` = TerminateProcess) 20 times at each step: `checked` (read-only checks done), `snapshot` (verified snapshot under its final name), `migrated` (**inside the transaction, before COMMIT**), `committed`, `pruned`; then 20 times at random moments over the measured upgrade window. After every kill the store passes `integrity_check`, its audit chain verifies, every v1 row is unchanged, and it is either all of version 1 (no `schema.upgraded` entry, no `backup_record`) or all of the upgrade (one of each, and the recorded snapshot exists). The next start then finishes the job: the store is upgraded, no `.partial` file is left, and every snapshot is complete, at version 1 and within the kept number.

Result: **7 passed** (baseline + 5 × 20 fixed-point kills + 20 random = 120 kills; 79 left the store at version 1, 41 upgraded; every next start finished the upgrade). Random kills landed (measured window 63–271 ms after the child's start): 12 after `checked` (i.e. during the snapshot backup and verify, the slowest step, so partial snapshots were exercised), 6 before the checks finished, 1 after `snapshot`, 1 after `pruned`. No random kill landed inside the migration transaction itself (it takes a few ms); that point is covered by the 20 kills at `migrated`.

A process kill is not a power cut: the OS still flushes its cache. The power-off run is ENV-A.

## T046: one instance per PC (`npm run e2e`)
- Same Windows user: with the first window minimized, a second launch exits with code 0 and the first window is restored; the first app's service process is unchanged.
- A launch Electron's lock cannot see: a second launch with its own profile folder (`--user-data-dir`), as another Windows user would have, reaches the service, whose machine-wide named-pipe lock stops it before any store is opened. It exits with code 4 and the message "TindahanPOS is already open on this PC (Windows user …). Close it there first." The first app is unaffected.
- **Not automated:** a second real Windows account (fast user switching) on ENV-A.

## T050: screens in the real app (`npm run e2e`)
A store is set up through the UI, the app is closed, then: `user_version` set to 99 → **refused** screen with "data version 99" and the store file; `user_version` set back to 1 → the upgrade to 2 fails (its column already exists) → **"The update could not be finished"** with the snapshot path under `snapshots\pre-migration-1-2-…`; the file overwritten → **recovery** screen. No buttons are offered. Each time the store file's SHA-256 is the same after the app has run and closed.

## Findings
1. **The app's quit kills the service without closing the database** (Phase 3 code: `ServiceSupervisor.stop()` posts `shutdown` and kills in the same call). A committed WAL is left beside the store after every normal quit. No data is lost (synchronous=FULL; the next start recovers it, as after a crash, and this is what the fault tests exercise), but every start begins with crash recovery, and the store file's bytes change at the next read-write open when the WAL is merged. The e2e startup spec merges the WAL first, through SQLite, so its hash checks only cover what the start under test does. **Follow-up:** a graceful stop (wait for the service to close the store, then kill after a timeout).
2. Research says `quick_check` at every start and `integrity_check` + `foreign_key_check` on copies and before migrating; the code follows it (the task text said "integrity check").
3. An audit-chain failure at start is only logged for now: the owner warning and the `audit.chain_failed` entry are AC-403 (US4, T057).
4. In recovery, refused and upgrade-failed modes only `app.status` is answered. Diagnostics and export in recovery mode arrive with US8.
