# Evidence: Phase 7, US4 "Audit history" (T057–T059), and the US3 audit approval (T053, T055)

Date: 2026-12-11 · Machine: owner's dev PC (Windows 10 Pro 19045, Node 24.18, npm 11) · Data: synthetic only.

## What exists
- `packages/service/src/commands/audit.ts`: `audit.query` (filters, 100 per page, oldest first, names joined; a cashier's approved filter through `useApproval`, whose use and audit entry commit together), `audit.export` (CSV, see contracts/commands.md), `audit.verifyChain`, and `recordStartupChain` for the check at start.
- The host passes the startup chain check (already run read-only by `startStore`) to the runtime, which records `audit.chain_failed` once per start; `app.status.auditIntegrity` warns until a later check passes. A store failing SQLite's integrity check also records `integrity.failed` in `machine-audit.log`.
- Window: "Audit history" in the menu for everyone. Filters by Manila date, person and event (plain words for every code); rows move with the arrow keys, Home and End; owners and managers export through the Windows folder picker (`window.pos.pickFolder`, main-process dialog, trusted window only) and run "Check for changes"; a cashier uses "Ask a manager to show". A red banner on every screen tells owners and managers when the history was changed outside the app.

## Checks

| Check | Result |
|---|---|
| `packages/service/test/audit-query.test.ts` | **19 passed**: AC-401 user + date range, event filter and paging, parsed detail without secrets, cashier refused and audited; US3 one approved filter paged within 60 s with `override.used` once, other filter / other cashier / after 60 s refused, approvals not interchangeable between operations, no export with approval; AC-402 no edit/delete/purge command, triggers refuse UPDATE/DELETE; AC-403 on demand (intact → `integrity.ok`; altered → `firstBadSeq` 3, `audit.chain_failed`, warning, still usable), cashier refused, at start (removed entry → recorded once, store opens), through the service host after a restart; AC-404 filtered CSV without secrets and audited, formula cells as text, missing folder and existing file refused with nothing written, training file named `TRAINING-…`, same-opId retry writes nothing again |
| `packages/service/test/audit-catalogue.test.ts` (T057a) | **3 passed**: commands.md list = contract codes; FR-030's categories (quoted from its text) map to catalogue codes and the rest are documented extras; every code has an emitter except 6 pending ones (US5 recovery ×3, US7 backup ×2, US8 bundle ×1) |
| `packages/service/test/permissions.matrix.test.ts` | audit rows filled in; the "cashier + manager override" column is now tested cell by cell (was todo): **42 passed, 9 todo** (backup, diagnostics, recovery mode) |
| `packages/service/test/host-start-failure.test.ts` | damaged file → `integrity.failed` recorded, other reasons not |
| `apps/desktop/src/renderer/features/audit/audit-screen.test.ts` | 3 passed: every code has plain words; Manila dates → UTC range covering the whole last day; time shown without offset |
| `tests/e2e/specs/us4-audit.spec.ts` | **passed**: last 7 days shown at once; event filter; arrow keys; export to a chosen folder (dialog stubbed) with no secrets in the file; "Check for changes" intact; a cashier sees the history with the owner's approval and has no export |
| `npm run verify` | exit 0 · **355 passed, 9 todo** |
| `npm run e2e` | first run: **19 passed, 1 failed**: `shell.spec.ts` guards the bridge's keys and now saw `pickFolder`. The change is intended (architecture.md §2 updated); the guard's list now includes it. Rerun below |
| `npx playwright test specs/shell.spec.ts` (after the guard update) | **5 passed**; the other 15 e2e tests had passed in the full run |

## Test-first record
- `audit-query.test.ts` red run before `audit.ts`: **17 failed** (`UNKNOWN_COMMAND audit.query`, …); the 2 AC-402 tests passed, since no such command existed and the triggers were already there.
- The `integrity.failed` assertion in `host-start-failure.test.ts` failed first (`expected false to be true`), then passed after the host change.
- After the red run some test failures were the tests' own: sessions belong to the window that signed in, so each person in a test now has their own window.
- Written after the code: the catalogue test, the screen test, the e2e test, the matrix override cells.

## Decisions and limits
- The startup check verifies the whole chain (it already ran in `startStore`); an incremental check from a stored checkpoint is not built. SC-002 (cold start < 5 s with ~250 000 entries) is not measured yet.
- Paging uses OFFSET; deep pages on a very large history will be slower. Not measured.
- The export file is written before the command commits. If the commit then fails, the file exists without its `audit.exported` entry (the retry with the same opId writes a new file only if the first attempt was not stored).
- `audit.integrityFailure` (a service event in the contract) is not sent; the warning travels in `app.status`.

## Code review of Phases 6 and 7 (2026-12-11) and fixes
Three reviewers (security, audit, window), each followed by a skeptic who tried to refute every finding: 15 findings, **12 confirmed, 3 refuted**. All 12 are fixed; they apply to US3 and US4 alike, so this section is linked from [us3-override.md](us3-override.md).

| # | Finding (confirmed) | Fix | Test |
|---|---|---|---|
| S0 | A refused use of an approval (invalid, expired, used) left no audit entry, and an `approvalId` skipped the normal permission check (FR-030) | `useApproval` audits every refusal as `permission.denied` `{operation, why, approvalId}` and keeps it (`keepEffects`); `audit.query` records it outside its rolled-back transaction | `override.test.ts` "every refused use of an approval is audited"; `audit-query.test.ts` refusals listed once each |
| S1 | A cashier could change the filter after asking; the manager approved generic words ("this filter"), not the filter covered | The filter is locked (`fieldset disabled`) while the prompt is open; the prompt states the dates, person and event in words | `audit-screen.test.ts` `describeFilter`; e2e us4 |
| S3 | The 60 s was measured on the PC clock; setting it back stretched an approval | Expiry also checked on the service's monotonic clock; an approval from before a restart counts as expired | `override.test.ts` "setting the PC clock back does not extend them" |
| S4 | `override.cancel` recorded result `denied` and accepted any operation/target text | Result `cancelled`; only an overridable operation/target pair is accepted (`VALIDATION` otherwise) | `override.test.ts` cancel tests |
| S5 | `override.request` for a non-overridable action was refused without an `override.denied` entry | Audited with `why: VALIDATION` | `override.test.ts` "refused at the request" |
| A0 | Entries cut from the end of the history left a valid chain (AC-403) | Migration `0003_audit_head.sql`: a one-row head moved by trigger, forward only, not deletable; `verifyChain` checks the last entry against it | `audit-chain.test.ts` ×3 (tail cut, all removed, last entry replaced) |
| A1, W1 | After a retryable error the window reused the opId with a changed payload (new file name, new approval), so a committed first attempt was never replayed | `Intent` keeps the opId only for the identical request (canonical JSON of type + payload) | `lib/intent.test.ts` (red on the old helper: 1 failed) |
| A3 | Switching to the training store hid the broken-chain warning | The host keeps the real store's last state while training; reopening the real store checks it again | `audit-query.test.ts` host test, training part |
| W0 | The person filter listed only active people | New read `audit.people` (owner, manager): everyone, deactivated people marked "(turned off)" | `audit-query.test.ts` "the person filter lists everyone" |
| W2 | A prompt left by navigation, sign-out or the idle lock was never recorded as cancelled (AC-302) | The prompt sends `override.cancel` when it goes away unsettled (a tick later, so React's development double mount does not) | e2e us3 (cancel path); not unit-tested |
| W3 | Opening the prompt did not move focus into it, so Escape did nothing | The prompt takes focus when it opens | e2e us3/us4; not unit-tested |
| W4 | Paging rebuilt the paging buttons and dropped keyboard focus | Only the table is rebuilt per page; the buttons stay | e2e us4; not unit-tested |

Refuted: the approval entries lacking the approved filter (FR-026 asks for operation, target, people and reason, which are recorded); a crash on invalid `detail_json` (the CHECK constraint keeps it out; the skeptic tried); the unavailable screen after a failed status (designed behaviour).

Limits: when the idle lock ends the session first, the automatic cancel is refused (`SESSION_LOCKED`) and nothing is recorded. The audit head detects tampering only by someone who does not also rewrite the head; it is not a signature.

Checks after the fixes: verify 395 passed / 6 todo, e2e 22 passed, fault 29 passed; see [us7-backup.md § Verification run](us7-backup.md#verification-run-2026-12-11-after-phase-8-the-phase-67-review-fixes-and-phase-9).
