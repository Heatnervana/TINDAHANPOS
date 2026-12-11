# Evidence: Phase 3, US1 "Install and set up a new store" (T026–T033)

Date: 2026-12-10 · Machine: owner's dev PC (Windows 10 Pro 19045, Node 24.18, npm 11) · Data: synthetic only.
Scope: T026, T027, T028, T029, T030, T031, T032, T033. **Not covered here:** T027a (needs US2 `user.create`), T027b and T034 (need the ENV-A VMs).

## Checks run (final state)

| Check | Command | Result |
|---|---|---|
| Typecheck, lint, format, unit tests | `npm run verify` | exit 0 · 20 files · **158 tests passed** (97 before Phase 3; 147 at the Phase 3 commit, +11 from the review fixes). Run twice in a row, both green |
| E2E (real Electron app, unpackaged build) | `npm run e2e` | **8 passed** (5 shell + 3 US1) |
| Setup fault harness | `npm run fault` | **9 passed** in about 100 s: 1 baseline + 7 R-4 steps × 20 kills (one inside the SQLite transaction) + 20 kills at random moments |
| Installer | `npm run dist` | exit 0 · `TindahanPOS-Setup-0.1.0.exe` 122,415,772 bytes |

## Tests added

| File | Tests | Covers |
|---|---|---|
| `packages/service/test/setup.test.ts` | 25 | AC-102: store, register, owner, recovery code, `store.created` audit, chain valid; `operation_result` stores only `{replayed, recoveryCodeShown}`; the DB file holds neither the recovery code nor the password; FR-011 unique ids; `ALREADY_SET_UP`; no `.pending-` left; 13 validation cases (business name/address, register name/number, username, display name, password policy, password = username in any case), and validation messages never echo the password; AC-103 `cleanPending`; machine.json is the commit point; through the host: ready mode, redacted replay of the same `opId`, `ALREADY_SET_UP` for a new one; AC-105 the owner is listed after a restart |
| `packages/service/test/training.test.ts` | 10 | AC-104 / FR-012 / R-12: separate `training\<id>\` root, `kind=training`, exactly the synthetic demo accounts (secrets verify), one `training.opened` entry; reopening returns the same store; `kind` cannot be changed to `real`; no users shared with the real store; FIS-13 `TRAINING_UNAVAILABLE` unless `not_activated`; `training.delete` and `training.reset` audited in the real store; cashiers, missing session and real ids refused (`PERMISSION_DENIED`, `NOT_TRAINING`); host: training mode, banner data, setup refused in training, not reopened after restart; from a real store opening training needs an owner or manager |
| `packages/service/test/app-status.test.ts` | 6 | T032 modes: noStore; ready after restart; recovery for a non-database file (only status queries allowed), unreadable machine.json, and a store written by a newer app (FR-042); upgradeFailed when a migration fails, with the data left exactly as it was |
| `packages/service/test/secrets.test.ts` | 5 | R-5 scrypt encoding (N=2^15, r=8, p=1, 16-byte salt, 32-byte key), salting, malformed or weakened encodings fail closed; recovery codes (100 bits, Crockford base32) and lenient typing |
| `packages/domain/test/files.test.ts` | 2 | R-12 `TRAINING-` prefix on every export or backup file name of a training store |
| `packages/service/test/idempotency.test.ts` | +1 | `request_hash` masks secrets (see review note below) |
| `packages/contracts/test/commands.test.ts` | +1 | every secret-looking payload field is declared in `SECRET_PATHS` |
| `tools/fault/setup.fault.ts` | 8 | T027 (below) |
| `tests/e2e/specs/us1-setup.spec.ts` | 3 | T029 (below) |

## Test-first record
- All Phase 3 unit tests were written before the code. First run: **48 failed** (missing modules and behaviour), the 97 existing tests still passed.
- After the implementation the 147 passed on the first full run. Two problems were found later by the e2e and the screenshots (below), not by the unit tests.
- Fault harness red-run: with `buildStore` changed to build straight into the final folder (no `.pending-`), **3 of 8 failed** ("expected 0 to be 1": an incomplete store under a final name after a kill at `pending`, at `migrated`, and at random moments). With the code restored, 8 passed.

## T027 fault harness (AC-103, SC-003)
- `npm run fault` (`vitest.fault.config.ts`, kept out of `npm test` because it takes about 90 s). The child (`tools/fault/setup-child.ts`) is bundled with Vite so the workspace TypeScript and the `?raw` SQL run in plain Node.
- The child is hard-killed (`SIGKILL` = TerminateProcess) as each R-4 step completes: `pending`, `migrated`, `filled` (all rows written, **inside the transaction before COMMIT**), `committed`, `closed`, `renamed`, `configured`, 20 times each. Then 20 kills at random moments, timed from the child's own start marker and spread from just before `pending` to just after `configured` in a measured run. Child processes do not share a SQLite connection, so the Phase 2 lock anomaly does not apply.
- The child writes a marker per step, so the run prints where each random kill landed. Two runs: `{after start: 7, after pending: 5, after migrated: 1, after committed: 2, after renamed: 2, completed: 3}` and `{after start: 4, after pending: 4, after committed: 1, after renamed: 2, completed: 9}`. "after start" means during the password hashing, before the store folder exists. The test requires the kills to spread over at least 3 places. The in-transaction case is covered every time by the `filled` step, not by chance.
- After each kill the startup rules run (delete `.pending-*`, read `machine.json`), then: no `.pending-` remains; **every folder under a final name is a complete store** (integrity_check ok, 1 store_meta with setup_completed, 1 active register, 1 active owner, 1 open recovery code, 1 `store.created`, 1 operation result, audit chain valid); machine.json names an existing store or is absent. When no store is active, setup is run again and must complete.
- Expected outcomes held: kills before the rename leave no store; a kill after `configured` leaves the active store.
- **Limit**: a process kill is not a power cut (Windows still flushes its cache). T027b repeats this as a VM power-off on ENV-A.

## T029 e2e (keyboard only)
1. Welcome → setup → recovery code → home, then a restart opens the sign-in screen (AC-102, AC-105). Only the keyboard is used: initial focus, Tab, typing, Enter, Space. It also checks that a short password is caught with focus moved to that field, the recovery code format, the "away from this PC" instruction, and that Continue stays disabled until the box is ticked.
2. Closing the app on the last setup step keeps nothing; the next start is the welcome screen with empty fields (AC-103).
3. Training from the welcome screen: banner "TRAINING – not real sales", 3 demo accounts with their demo secrets shown; gone after a restart (AC-104).

Found by the e2e and fixed:
- **Focus bug**: after a failed step check the wizard tried to focus the first invalid field before React had rendered it as invalid. Focus now moves in an effect after render.
- **No design tokens applied** (seen in screenshots, not by any test): a comment in `tokens.css` contained `bg-*/`, which closed the comment early, so the whole `@theme` block was dropped. The build only printed a CSS warning. Fixed; the built CSS now has the token utilities. *Follow-up worth considering: fail the build on CSS warnings.*

## Review fixes (code review of 7124149, now 9165567†, 9 findings, all fixed)

| # | Finding | Fix | Test |
|---|---|---|---|
| 1 | The setup screen crashed (blank window) when a retry got the replayed result, which has no recovery code; the error text also said "Nothing was saved" when the service had not answered | `readCreated` handles the replay; the owner is told the code was already issued and how to get a new one. SERVICE_UNAVAILABLE now says "Try again: it will not be done twice"; only INTERNAL says nothing was saved | `apps/desktop/src/renderer/lib/outcome.test.ts` (new `desktop` vitest project) |
| 2 | A retried `setup.openTraining` with the same opId got NOT_ALLOWED_IN_MODE after the switch to training | In training mode the host answers it with the open training store | training.test.ts "retried setup.openTraining" |
| 3 | `training.reset` deleted the old store before building the new one, so a failed build left a deletion with no audit entry | The new store is built first; deleting the old one is the last step (and a failed delete removes the new one) | training.test.ts "reset whose new store cannot be built" |
| 4 | A training store that could not be opened put the whole app in recovery, or gave INTERNAL forever | Opening a store no longer touches the open one until it succeeds; a broken or newer training store is deleted and rebuilt; a failure answers TRAINING_UNAVAILABLE and keeps the mode | training.test.ts "cannot be opened is rebuilt", "newer app is rebuilt" |
| 5 | Each retry of opening training added another `training.opened` entry | The entry carries the opId and is written once per opId, also across restarts | training.test.ts "audits once", "after a restart" |
| 6 | A failed status query right after setup replaced the one-time recovery code screen | After setup only the footer status is refreshed, never the view | Not covered by an automated test (renderer state); checked by reading the code |
| 7 | `verifySecret` accepted scrypt costs up to about 4 GiB from a stored hash | Cost capped at logN ≤ 17, r ≤ 16, p ≤ 2 | secrets.test.ts "refuses costs far above" |
| 8 | The random-kill coverage claim was not backed by data | In-transaction kill step, aimed random kills, landing report (above) | fault harness |
| 9 | The secret-field guard only matched 7 names and plain objects | It now matches pin, passphrase and similar names and the shared secret schemas, and walks unions, arrays, records and pipes | commands.test.ts "detector finds secrets" (the old walker had no union, array or record handling, so it could not have found these; it was replaced rather than run against the probe) |

Test-first for the fixes: the new tests ran before the code changes. **7 failed** as intended (5 training, 1 scrypt cap, plus the renderer test file, which could not load without `outcome.ts`). Two older tests (setup host replay, training delete) also failed in that one parallel run and passed when run alone and in every run since (two full `npm run verify` runs). They are probably slow scrypt-heavy tests under load; watch for timeouts.

## Design notes and deviations
1. **AC-102 "the owner is signed in" is partial.** Sessions and `auth.signIn` are US2. Setup ends on a "store is set up" home screen; after a restart the sign-in screen lists the owner, but signing in is not possible yet (the screen says so). US2's renderer work must sign the owner in straight after setup (the password is still in memory at that point).
2. **The host now opens the store at start** (minimal open: cleanup `.pending-*`, read machine.json, open, migrate, check `store_meta.kind`). The full startup sequence (integrity check, audit chain, pre-migration snapshot) is still T048. Downgrade, unreadable files and a missing store give `recovery`; a failed migration gives `upgradeFailed`.
3. **Idempotency before a store exists** (documented in contracts/commands.md): `setup.createStore` writes its `operation_result` into the new store in the same transaction; refusals before that are not stored. `setup.openTraining` from the welcome screen is idempotent by construction (one training store).
4. **Security fix found while building setup**: `request_hash` was SHA-256 over the full payload, so it would have been an unsalted fast hash of every password and PIN. Secret fields are now masked first (`SECRET_PATHS` in contracts, guarded by a contract test).
5. **Orphan store after a crash between the rename and machine.json** is kept, never deleted; setup starts again (research.md R-4 note).
6. **The training store is not remembered across restarts**: machine.json never names it, so a restart returns to the welcome screen (or the real store). Opening training from Settings by an owner or manager is wired in the service (`setup.openTraining` with an actor) but needs US2 sessions and the Settings screen (T042c).
7. Demo account secrets are public constants (`DEMO_ACCOUNTS` in contracts) because AC-104 shows them on the training sign-in screen. They exist only in training stores.
8. Paths: the e2e is `tests/e2e/specs/us1-setup.spec.ts` (the existing specs folder), not `tests/e2e/us1-setup.spec.ts` as tasks.md says. The renderer features are under `apps/desktop/src/renderer/features/` as tasks.md says.
9. **Design tokens** are emitted from DESIGN.md into `apps/desktop/src/renderer/styles/tokens.css` (DESIGN.md § Exports). Values are still PROPOSED. Buttons are 44 px high (DESIGN.md hit target ≥ 44 px; its button token says 40 px). Not yet reviewed with Impeccable; screenshots were checked by eye at 1366×768.

## Packaging
`npm run dist` exit 0. The installer is 122,415,772 bytes (Phase 2: 122,402,328). Only `better-sqlite3/prebuilds/win32-x64.node` is unpacked. The packaged app was **not launched**: its data folder would be the real `%PROGRAMDATA%\TindahanPOS`. First launch from the installer is T034 on ENV-A.

† 2026-12-11: the commit author email was rewritten to the GitHub noreply address before the first push. The code is unchanged, but the commit IDs changed; the new ID follows each old one.
