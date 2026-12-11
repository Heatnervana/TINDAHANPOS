# Evidence: Phase 10, US8 diagnostics and support bundle (T067–T069)

Date: 2026-12-11 · Machine: owner's dev PC (Windows 10 Pro 19045, Node 24.18, npm 11) · Data: synthetic only.

## What exists
- `packages/service/src/diag.ts`:
  - `diagSummary`: the FR-050 fields. App version and build ID (FR-052) come from the host's build info. Schema version and store ID come from `app.status`. Free space is that of the data folder. The last data check is the later of two times: the checks at start (quick_check plus the audit chain on the real store) and the latest `integrity.ok` / `integrity.failed` / `audit.chain_failed` entry. The last backup is the newest `manual` `backup_record`.
  - `buildBundle`: one JSON file holding:
    - the summary, the mode and any start problem;
    - the environment: OS release, architecture, Node, Electron, SQLite, CPUs, memory, time zone;
    - check results, only with a store open: quick_check, the audit chain, rows per table;
    - the application logs of the last 7 Manila days plus `service-stderr.log` (the end of each, at most 2 MB);
    - `machine-audit.log`.

    Logs are allow-listed when they are written (`log.ts`, T014). In addition, every profile path (`C:\Users\<name>`, in any escaping) becomes `%USERPROFILE%`. No business record is read: only counts.
  - `writeBundle`: writes a hidden partial file, flushes it, then renames it. It never replaces an existing file.
- `packages/service/src/commands/diag.ts`:
  - `diag.summary` (R) and `diag.exportBundle` (W), for owner and manager (`diag.view`).
  - The export is audited as `diag.bundle_exported`: `ok` with `{file}`, or `failed` with `{why}` and the answer `DEST_UNWRITABLE`.
  - A retry with the same opId returns the stored result.
  - File name: `tindahanpos-support-YYYYMMDD-HHmmss.json` in Manila time, with `TRAINING-` first in the training store.
- Recovery, refused and upgrade-failed modes (AC-802): the host answers both commands itself, with no sign-in (anyone at the PC), and the store file is never opened.
  - The store ID is the name of the store's folder.
  - The export is recorded in `machine-audit.log`.
  - A retry with the same opId gets the first answer from memory, so no second file is written.
- `tools/scan-bundle.ts` (T067): the automated secret scanner.
  - It finds given secrets (raw, escaped once and escaped twice), `scrypt$` hashes, recovery codes (grouped or compact), values under secret-like keys at any escaping level, and profile paths.
  - Usage: `node tools/scan-bundle.ts <bundle.json> [--secret <value>]...`. Exit 1 on a finding, 0 when clean.
  - It reports positions, never values.
- Window:
  - Settings → "About & diagnostics" (owner, manager): the eight fields and "Save a support file…" (Windows folder picker).
  - The store-problem screen has the same panel and button, with no sign-in. There, the last check and last backup read "Not known: the store is not open" rather than "Never".

## Checks

| Check | Result |
|---|---|
| `packages/service/test/diag.test.ts` (T067) | **8 passed**: FR-050 fields, before and after a check and a backup; a cashier is refused both commands, audited, with nothing written; the bundle holds versions, environment, checks, and logs from today and 6 days ago but not 10 days ago; profile paths are redacted in log lines escaped twice, including another account whose name has spaces; `scanBundle` finds nothing with every test password and the recovery code as known secrets; the export is audited; a missing folder gives `DEST_UNWRITABLE`, audited as failed; the same-opId retry writes no second file. AC-802: recovery mode without sign-in, the store file's hash unchanged, the export in `machine-audit.log`, the store ID from the folder, retry and `OP_ID_CONFLICT` without a store. `diagSummary`: the last check is the later of the start check and the audited check, using the real store only |
| `tools/test/scan-bundle.test.ts` | **5 passed**: a clean bundle passes (UUIDs, hashes, `C:\Users\Public`); each rule finds its leak; each leak is found inside a log line escaped twice; the command line runs from this checkout's folder (with a space) and exits 1 on a finding and 0 when clean |
| `permissions.matrix.test.ts` | the "Diagnostics view / support bundle" row now runs: owner and manager ✓, cashier ✗ with `permission.denied`. The recovery-mode row has no roles; it is covered by `diag.test.ts` |
| `audit-catalogue.test.ts` | every audit code now has an emitter (the pending list is empty) |
| `apps/desktop/.../diagnostics.test.ts` | **3 passed**: Manila time to the minute; labels for every field; recovery-mode wording |
| `tests/e2e/specs/us8-diagnostics.spec.ts` (T069) | **passed**: the owner sees the data folder, store ID and build ID (the same as the footer) and "Never" for the backup; the saved support file passes `scanBundle` with the owner password |
| `tests/e2e/specs/us6-startup.spec.ts` (AC-604/AC-802) | **passed**: on the recovery screen the only button is "Save a support file…"; the store ID is shown; the last backup reads "Not known"; the file is saved with mode `recovery` and `opened: false`; the export is in `machine-audit.log`; the store file is unchanged |
| `npm run verify` | exit 0 · **414 passed, 3 todo** (46 files) |
| `npm run e2e` | exit 0 · **23 passed** |

Two earlier runs of `npm run verify` in the same session did not pass:
1. `startup.test.ts` "upgrades a version-1 store": the harness waited only Vitest's default 1 s for start-up. It now waits up to 20 s (`host-harness.ts`).
2. 5 tests that hash passwords (sign-in delay, switch user, audit paging, one matrix row) hit the 5 s test limit. All passed on the next run, unchanged. Recorded as an open item: these tests are slow under load.

## Test-first record
- `diag.test.ts`, red before the commands existed: **6 failed** (`UNKNOWN_COMMAND` and nothing written).
- The redaction test (review F1), red against the old separator pattern: 1 failed (no `%USERPROFILE%` in the log), green with the new one.
- The scanner and its first tests were written together. The review fixes to the scanner were reproduced by the review agents before the fix. Their tests were written after the fix.

## Code review (2026-12-11, 2 lenses, each finding verified)

| # | Finding | Outcome |
|---|---|---|
| P1 | Profile paths inside log lines are escaped twice in the bundle and were not redacted | **fixed**: separators match any escaping; each file is also cleaned before it is embedded |
| P2 | The scanner missed leaks inside the log strings (escaped quotes, 4-backslash paths, escaped secrets) | **fixed**: escape-aware rules; known secrets searched in 3 forms |
| P3 | The scanner's command line did nothing and exited 0 when its path had a space | **fixed**: `pathToFileURL` |
| P4 | Profile folder names with spaces were only partly redacted | **fixed**: the name runs to the next separator or quote |
| C2 | In recovery mode the summary said "Never" / "Not yet" / no store ID | **fixed**: "Not known: the store is not open"; store ID from the folder |
| C5 | "Last data check" ignored the checks at every start | **fixed**: the later of the start check and the audited check |
| C6 | Without a store, a same-opId retry wrote a second file | **fixed**: answers kept in memory; a different payload gets `OP_ID_CONFLICT` |
| C3 | While the disk is critical, the bundle cannot be exported with a store open | not a defect: it is a write (audit entry); documented disk-critical behaviour. Recovery mode is unaffected |
| C4 | The file is renamed into place inside the transaction; a failed commit would leave it | not changed: only a crash between rename and commit leaves the file. That is harmless, and a retry writes a new one |
