# Evidence: Phase 6, US3 "Manager override" (T053–T056)

Date: 2026-12-11 · Machine: owner's dev PC (Windows 10 Pro 19045, Node 24.18, npm 11) · Data: synthetic only.

## What exists
- `packages/domain/src/permissions.ts`: `OVERRIDE_RULES` (what may be approved: `settings.update` → `setting:idle_lock_minutes` needs `settings.idleLock`; `audit.query` → `audit` needs `audit.view`), `APPROVAL_TTL_SEC = 60`, `approvalSubject()` (the canonical bytes an approval covers).
- `packages/service/src/commands/override.ts`: `override.request`, `override.cancel`, and `useApproval()` used by approved commands. Rules: contracts/commands.md "Overrides (US3)".
- `settings.update` accepts `approvalId` for the idle lock; the `settings.changed` entry carries approver and reason.
- Window: `features/override/AskManager.tsx` (inline, reusable: operation, target, exact payload → approval id), `lib/approval.ts` (same hash as the service; pinned by `approval.test.ts`). Settings shows the idle lock to cashiers with "Ask a manager to save".

## Checks

| Check | Result |
|---|---|
| `packages/service/test/override.test.ts` | **12 passed**: AC-301 approve and use (approver never signed in, next action denied again, owner approves, same-opId replay returns the stored result); AC-302 wrong secret, cashier approver, inactive manager, self-approval, approver lockout after 5 wrong, cancel audited, non-overridable operation/target; AC-303 reuse → `APPROVAL_USED`, 60 001 ms → `APPROVAL_EXPIRED`, other payload / other cashier / unknown id → `APPROVAL_INVALID` (the right one still works after), extra business field → `PERMISSION_DENIED` |
| `apps/desktop/src/renderer/lib/approval.test.ts` | 1 passed: window hash equals the service hash (fixed SHA-256 vector) |
| `tests/e2e/specs/us3-override.spec.ts` | **passed**: a cashier changes the idle lock with the owner's password and a reason on the same screen; cancel and a wrong password change nothing; the cashier stays signed in |
| `npm run verify` | exit 0 · 314 passed, 25 todo |
| `npm run e2e` | 19 passed |

## Test-first record
No red run of `override.test.ts` is recorded (the session's context was reset while the service and its tests were being written), so this evidence does not show the tests failed first. The window component and its e2e test were written after the service.

## Audit approval (added in Phase 7)
The `audit.query` approval (one filter, paged for 60 s, consumed as `read:<approvalId>`) is tested in `audit-query.test.ts` and `us4-audit.spec.ts`: see [us4-audit.md](us4-audit.md). T053 and T055 were ticked then.

## Code review (2026-12-11)
Findings S0, S1, S3, S4, S5, A1 and W2–W3 concern overrides; they are fixed and listed in [us4-audit.md](us4-audit.md#code-review-of-phases-6-and-7-2026-12-11-and-fixes).
