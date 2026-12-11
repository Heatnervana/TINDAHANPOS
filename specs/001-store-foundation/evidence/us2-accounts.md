# Evidence: Phase 4, US2 "Accounts, roles, sign-in and lock" (T035–T042c, plus T027a)

Date: 2026-12-10 · Machine: owner's dev PC (Windows 10 Pro 19045, Node 24.18, npm 11) · Data: synthetic only.
Scope: T027a, T035, T036, T037, T038, T039, T040, T041, T042a, T042b, T042c, T042. **Not covered here:** permission-matrix cells whose commands arrive with later stories (listed below), T027b (ENV-A VM power-off).

## Checks run (final state)

| Check | Command | Result |
|---|---|---|
| Typecheck, lint, format, unit tests | `npm run verify` | exit 0 · 26 files · **228 tests passed, 25 todo** (158 before Phase 4; 219 at the Phase 4 commit, +9 from the review fixes) |
| E2E (real Electron app, unpackaged build) | `npm run e2e` | **13 passed** (5 shell + 3 US1 + 5 US2) |
| Fault harnesses | `npm run fault` | **15 passed** (217 s after the review fixes): setup (9, as in Phase 3) + user.create (6, below) |

## Tests added

| File | Tests | Covers |
|---|---|---|
| `packages/service/test/permissions.matrix.test.ts` | 26 + 25 todo | T035 / SC-004 / AC-202. The rows are **read from spec.md**, so editing the matrix changes the test; a test fails if the matrix gains a row this file does not know. Each cell runs on a fresh store through the trusted service: ✓ cells succeed; ✗ cells answer `PERMISSION_DENIED`, change nothing (digest of users, store and register) and write one `permission.denied` entry per refused command with the actor and the operation. "Delete real-store business data": no such command exists (only `training.delete`) |
| `packages/service/test/auth.test.ts` | 19 | T036. Sign-in result, 256-bit token found nowhere in the DB file, replay without token; wrong / unknown / inactive refused alike and audited without the secret; AC-204 delay 30 → 60 → 120 → 240 → 300 → 300 s (the right secret waits too), cleared on success, **kept across a restart**; token bound to its window; AC-203 lock, unlock, switch user, sign-in over an existing session, sign-out; AC-201 create with audit (who, whom, role) and scrypt hash; `USERNAME_TAKEN`; no role change between PIN and password accounts; before/after on update; AC-205 deactivation and reset end the user's session (event to their window, `end_reason`), past entries stay attributed; manager resets only cashier PINs, new secret follows the target's policy; `user.list` (owner only); AC-206 last owner cannot be deactivated or demoted, with the explanation; own secret change (wrong current, policy by role); AC-207 restart ends all sessions, audits `service.restarted`, old token → `SESSION_ENDED` reason `restart`, nothing committed lost; a graceful stop leaves nothing to report |
| `packages/service/test/idle.test.ts` | 6 | T037 / R-6 with a fake clock: locks at exactly 5 min (not at 4:59.999), event to the window, one audit entry; a request after the period is refused before the timer runs; `session.touch` and writes count as activity, reads do not; a touch does not unlock; a new idle period applies to open sessions; heartbeat sends at most 1 per 15 s with one trailing beat, none without activity, none after stop |
| `packages/service/test/settings.test.ts` | 8 | T042a: owner edits business (before/after of every field, FR-032) and register (`register.updated`); owner and manager set the idle lock, cashier refused; a mixed request a role cannot fully do is refused as a whole; an unknown `approvalId` → `APPROVAL_INVALID`; validation of branch code, trade name, names, register number, idle 0/31/2.5, empty; `settings.get`; `session.touch` resets the idle timer |
| `apps/desktop/src/renderer/lib/session.test.ts` | 2 | Restart / deactivated / reset notices, quiet for sign-out and switch; the wait text after too many tries |
| `tools/fault/user-create.fault.ts` | 6 | T027a (below) |
| `tests/e2e/specs/us2-accounts.spec.ts` | 3 | T038 (below) |

Existing tests changed: `training.test.ts` (a request without a session now answers `NOT_SIGNED_IN`, retryable, instead of `PERMISSION_DENIED`), `idempotency.test.ts` (its test handlers declare `access: 'public'`).

## Test-first record
- `permissions.matrix`, `auth`, `idle` and `settings` tests and the shared fixture (`store-fixture.ts`) were written before the code. Red run: **55 failed**: every test of those files, because the store runtime did not exist yet (`createStoreRuntime is not a function`). That red run proves the tests ran, not that each one fails for its own reason.
- Written **after** the code: the tests for `settings.get` and `user.list` (two read commands added during the renderer work, see Contract changes), the renderer text tests, the e2e specs and T027a.

## T027a: user.create interrupted (`npm run fault`)
A child process signs the owner in and runs `user.create`. It is hard-killed (`SIGKILL` = TerminateProcess) 20 times at each point. The kill points are TEMP triggers on the child's own connection, so nothing is added to the store file:
- `user`: after the `app_user` row (inside the transaction)
- `audit`: after the `user.created` entry (inside)
- `result`: after the `operation_result` row, the last write before COMMIT (inside)
- `committed`: after the command returned

After every kill, the store passes `integrity_check` and its audit chain verifies. It holds either all of the user (row, audit entry, op result) or none of it: none at the three inside points, all at `committed`. Then the client's retry runs with **the same opId**, and afterwards the user exists exactly once.

Then 20 kills at random moments around the command. One run landed `{after signedIn: 11, after start: 7, completed: 2}`. "After signedIn" means during user.create's hashing or transaction. None of those 11 left a user. Outcomes over 100 kills: 22 created (20 `committed` + 2 completed), 78 nothing; every retry created exactly one user.

## T038: e2e (keyboard only)
1. Setup by keyboard; the owner is **signed in straight after setup** (AC-102, the Phase 3 open item).
2. People → Add a person: a cashier with a PIN (AC-201).
3. **Ctrl+L** locks; the lock screen shows neither the store name nor the people list (AC-203); focus is in the secret field.
4. Switch user from the lock screen: a wrong PIN shows the error and refocuses, then the right PIN signs the cashier in. The cashier gets no People menu.
5. Ctrl+L, then unlock with the PIN. Sign out; the owner signs in from the list with the password.
- AC-207: the service process is killed while the owner is signed in. The window shows "The system restarted. Please sign in again." and the sign-in list, with the owner still there.
- T042c: Settings: change the business name and the idle lock by keyboard; Home shows the new name.

Every step reaches its control with Tab (the test presses Tab until the control has focus), never the mouse. The PIN pad buttons are for touch and skipped by Tab; digits are typed.

## Design notes and deviations
- **Store runtime** (`packages/service/src/runtime.ts`): one per open store. It owns the bus, the sessions and the idle check, and resolves the envelope's `session` token into `CallContext.actor` before the bus runs. The host and the tests use the same code.
- **Bus**: handlers declare `access` (`public` | `session` | `signedIn`, default `signedIn`, so a new command needs a session unless it says otherwise). Session errors are retryable and never stored. `Rejection({ keepEffects })` commits what the handler wrote before refusing: needed so a wrong secret still counts and a permission denial is still audited. `onCommit` runs in-memory follow-ups (token map, events) only after COMMIT.
- **Sessions**: tokens are in memory only (R-6). A token the service does not know is from before a restart, so the answer is `SESSION_ENDED` with reason `restart`. The service also sends `session.ended {reason: restart}` to every window that connects after a restart that ended sessions. A graceful stop ends sessions with `end_reason = restart` and no audit entry; an unexpected stop is audited at the next start (`service.restarted`).
- **Roles are read from the database on every request**, so a role change applies at once.
- **Delay policy**: 5 free tries, then 30 s doubling to 300 s. Unknown and inactive accounts cost one hash too, so timing does not tell them apart. They are audited but not counted, because there is no account to count against.
- **Audit order**: `session.ended` entries come before the event that caused them (`user.deactivated`, `user.secret_reset`).
- **Not built (later stories)**: manager override (US3; `approvalId` is refused as `APPROVAL_INVALID`); `auth.reissueRecoveryCode` (US5); audit query/export, backup, diagnostics (US4, US7, US8). Their matrix cells are `it.todo` with the story named.

## Contract changes (contracts/commands.md)
- New error codes `NOT_SIGNED_IN`, `SESSION_LOCKED`, `SESSION_ENDED`, with a "Sessions" section documenting access, retryability and events.
- **Two read commands added**: `settings.get` (any session; the Settings screen needs current values) and `user.list` (owner; reactivating a user needs inactive users). Both are coordinator decisions, recorded here for review.
- `user.update` refuses a cashier ↔ manager/owner role change with `VALIDATION` (the secret kind would not match); the person gets a new account.

## Code review (2026-12-10) and fixes
`/code-review high` of 4fe0601 (now aacc38d†) found 8 issues; all are fixed. The new tests were written first and failed for the stated reason: the red run had 8 failures. They are in `packages/service/test/sessions.review.test.ts`, `idle.test.ts` and `tests/e2e/specs/us2-accounts.spec.ts`.

| # | Finding | Fix |
|---|---|---|
| 1 | If the idle-lock audit entry could not be written (disk full), every request from that window failed with INTERNAL | The lock is set in memory first. Its audit entry and event are best effort, and a failure is reported through `onInternalError` |
| 2 | A retry of a committed write got a session error instead of its stored result (after a restart or lock) | An identical request (same opId, type and payload hash) is replayed before the session check |
| 3 | Locking right after setup left the one-time recovery code on screen, with a menu bar that did nothing | The menu bar shows only on store screens. A lock during the recovery code shows the lock screen; unlocking shows the code again |
| 4 | `op.status` was public and answered anyone | It needs a session (locked is fine) and answers only the sender. **Migration 0002** adds `operation_result.actor_user_id` (the store schema is now version 2) |
| 5 | Opening training from Settings ended the real session as `restart`, with no audit entry | The command ends the opener's session as `switch`, audited, in its own transaction |
| 6 | The heartbeat throttle used the wall clock: a clock set back stalled it, and the screen locked during use | It uses `performance.now()` |
| 7 | An owner who demoted themselves kept the owner menus; every click was refused and audited | Editing yourself updates the name, role and menus at once |
| 8 | Sessions of closed or reloaded windows stayed live and were idle-locked later | When the last port of a window closes, its sessions end as a sign-out (`cause: windowClosed`) |

Also fixed while verifying: `auth.test.ts` checked that a new PIN never appears in the store with a plain substring test, and '2468' matched by chance inside a random hash. Those checks now match whole values only.

The screens were checked from screenshots (Home, Add person, People, Settings, lock, PIN error, sign-in at 1350×730). They have not had an Impeccable review.

† 2026-12-11: the commit author email was rewritten to the GitHub noreply address before the first push. The code is unchanged, but the commit IDs changed; the new ID follows each old one.
