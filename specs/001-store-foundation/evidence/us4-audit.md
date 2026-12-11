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
