# Evidence: Phase 8, US7 "Back up now" (T060–T063)

Date: 2026-12-11 · Machine: owner's dev PC (Windows 10 Pro 19045, Node 24.18, npm 11) · Data: synthetic only.

## What exists
- `packages/store-sqlite/src/backup.ts` `backupStore`: checks the folder exists and is a folder, that the file name is free, and that there is free space for 1.2 × the store + 10 MB. Then `VACUUM INTO` a hidden `.<name>.partial` beside the destination (the whole store at one moment, one statement), verifies the copy with the same check as the pre-migration snapshot (`verifyCopy`: integrity check, foreign keys, schema version, rows per table; journal mode DELETE so the file stands alone), flushes it and renames it. It checks again that the name is still free just before the rename. Any failure removes the partial file; an existing file is never replaced.
- The bus gained a `prepare` step for writes: it runs before the transaction (after the replay and disk checks), because `VACUUM INTO` cannot run inside one. `backup.now` copies in `prepare` (only for an owner or manager) and then, in one transaction, records `backup_record` (`manual`, verified, `{counts}`) and audits `backup.created` `{file, sizeBytes}`. A failure audits `backup.failed` `{why}` and answers `DEST_UNWRITABLE`, `DEST_FULL` or `VERIFY_FAILED` with words that say what to do. A retry with the same opId returns the stored result without copying again.
- File name `tindahanpos-backup-YYYYMMDD-HHmmss.db` in Manila time, `TRAINING-` first in the training store, `-2`, `-3`… if taken.
- Window: Settings → "Backup" (owner, manager): "Back up now…" opens the Windows folder picker, shows "Backing up… Keep the drive plugged in.", then the path and size, or the reason it failed.

## Checks

| Check | Result |
|---|---|
| `packages/store-sqlite/test/backup.test.ts` (T060) | **9 passed**: one verified file with the same rows per table and schema version and nothing beside it; the store at one moment (later writes not in it); a write still open on another connection is not in the copy and commits afterwards; missing folder, a file in place of the folder, too little space (refused before anything is written), an existing file never replaced, a leftover partial replaced |
| `packages/service/test/backup.test.ts` (T062) | **7 passed**: verified copy recorded and audited, path and size returned (AC-701); same-opId retry copies nothing; training file `TRAINING-…`; missing folder → `DEST_UNWRITABLE` + `backup.failed`, store unaffected; full → `DEST_FULL`, nothing written; file in place of the folder; cashier refused and audited, nothing written (AC-703) |
| `packages/service/test/permissions.matrix.test.ts` | "Back up now" row filled (owner ✓, manager ✓, cashier ✗) |
| `packages/service/test/audit-catalogue.test.ts` | `backup.created` and `backup.failed` now have emitters (no longer pending) |
| `tools/fault/backup.fault.ts` (T061, SC-003) | **7 passed in 191 s**: the uninterrupted run; 20 kills at each of 5 points (copy written, copy verified, renamed, record written, committed) and 20 at random moments. After every kill the store passes its integrity check and chain check and holds the record and `backup.created` only if the command committed; a file under a final name is always a whole copy that passes the integrity and chain checks with the same people and schema version; a recorded backup's file exists; the retry with the same opId then succeeds |
| `apps/desktop/src/renderer/features/settings/size-text.test.ts` | 1 passed (bytes, KB, MB, GB) |
| `tests/e2e/specs/us7-backup.spec.ts` (T063) | **passed**: the owner backs up to a chosen folder (dialog stubbed); one `tindahanpos-backup-…db` file that starts with the SQLite header; the window shows its name and size; a folder that is gone gives "cannot write there" and writes nothing |

## Test-first record
- `store-sqlite/test/backup.test.ts` red run before `backup.ts`: **8 failed** (`backupStore is not a function`). The concurrent-connection test was added after the code and passed at once.
- `service/test/backup.test.ts` red run before the command: **7 failed**.
- Written after the code: the fault harness, the size test, the e2e test, the matrix row.

## Decisions and limits
- **The copy is made outside the command's transaction.** `VACUUM INTO` cannot run in one. A kill after the rename and before the commit leaves a complete, verified file with no `backup_record` (the fault test counts this case, "renamed"); the client's retry then makes a second file. Nothing half-written ever has a final name.
- A kill can leave a hidden `.…partial` file in the chosen folder. The next backup to the same name replaces it; another name leaves it there.
- "Read-only destination" (AC-702) is covered as "cannot write there" for a missing folder and a file in place of a folder. A write-protected USB drive was not tested; Windows' read-only folder attribute does not block writing. To do on ENV-A with real removable media, with the power-off case (a process kill is not a power cut).
- The free-space margin (1.2 × + 10 MB) is a guess, not measured.
- Backups are not scheduled (S4) and not restored by the app yet (restore is part of US5/US8 and later slices).

## Verification run (2026-12-11, after Phase 8, the Phase 6–7 review fixes and Phase 9)

| Check | Result |
|---|---|
| `npm run verify` (typecheck, lint, format, unit tests) | exit 0 · **395 passed, 6 todo** (43 files) |
| `npm run e2e` | exit 0 · **22 passed** (includes us3, us4, us5 recovery, us7 backup) |
| `npm run fault` | exit 0 · **29 passed in 697 s** (setup, user.create, migration with the new 0003, backup) |
| Earlier in the same session | one e2e failure: `us6-startup.spec.ts` expected the snapshot name `pre-migration-1-2-…`; migration 0003 makes it `1-3`. The test now reads the latest version from the migrations folder. Unit tests pinned to version 2 were changed the same way |
