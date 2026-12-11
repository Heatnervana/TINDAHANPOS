# Evidence: Phase 9, US5 "Owner recovery" (T064–T066)

Date: 2026-12-11 · Machine: owner's dev PC (Windows 10 Pro 19045, Node 24.18, npm 11) · Data: synthetic only.

## What exists
- `packages/service/src/commands/recovery.ts`:
  - `auth.recoverOwner` (no session): checks the new password against the policy first (a refusal does not count as an attempt), then the code against the one open `recovery_code` (slow hash, after normalising what was typed by hand). Wrong codes count on the code row with the sign-in delay policy (5 free, then 30 s doubling to 5 min), so a restart keeps the wait. Success sets the password of the first owner set up who is still active, clears their sign-in delay, ends their sessions (`secret_reset`), retires the code, issues the next one and audits `auth.recovery_used`. Failures audit `auth.recovery_failed` `{reason, failedCount?, retryAfterSec?}`; the code never appears in the audit or in `operation_result`.
  - `auth.reissueRecoveryCode` (owner only, password typed again): retires the open code, issues a new one and audits `auth.recovery_reissued`. A non-owner is refused and audited `permission.denied`; a wrong password counts toward the owner's sign-in delay.
  - Both answer a replay with `{ replayed: true, recoveryCodeShown: true }`, never the code.
- Window: "Forgot owner password?" under the sign-in list (not in the training store) → recovery code + new password twice → the new code is shown once on the same screen as at setup. Below the form, AC-503's text: no back door; support helps only after checking ownership; the data stays on this PC. Settings → "Recovery code" (owner): password, then "Issue a new recovery code", which shows the new code full-screen until it is written down. The Home note now points there.

## Checks

| Check | Result |
|---|---|
| `packages/service/test/recovery.test.ts` (T064) | **10 passed**: AC-501 new password works and the old one does not, the new code is shown once and is in no stored row, the old code is refused, exactly one open code, the new code works in turn; hand-typed code (lower case, spaces, O for 0); the owner's sessions end and their sign-in delay is cleared; same-opId replay returns only the marker; a password breaking the policy is refused without using the code. AC-502: 5 wrong codes → `LOCKED_OUT` 30 s even for the right code, which works after the wait; failures audited without the code; the wait survives a restart. AC-504: new code, old one refused, audited; wrong password refused with the code unchanged; a manager is refused and audited |
| `packages/service/test/audit-catalogue.test.ts` | the three recovery codes have emitters (only `diag.bundle_exported` is still pending, US8) |
| `tests/e2e/specs/us5-recovery.spec.ts` (T066) | **passed**: the owner re-issues the code in Settings with their password; signed out, "Forgot owner password?" shows the no-back-door text, refuses the setup code (retired), accepts the new code typed in lower case, shows the next code once, and the new password signs in |
| Full verification run | see [us7-backup.md § Verification run](us7-backup.md#verification-run-2026-12-11-after-phase-8-the-phase-67-review-fixes-and-phase-9): verify 395 passed, e2e 22 passed, fault 29 passed |

## Test-first record
- `recovery.test.ts` red run before `recovery.ts`: **10 failed** (`UNKNOWN_COMMAND`). After the code, one failure was the test's own (it read the last audit entry after a later attempt); fixed in the test.
- Written after the code: the e2e test.

## Decisions and limits
- **Which owner** (not stated in the spec or contract): the code resets the first owner set up who is still active. With several owners, another owner can reset a password from People; the recovery screen says so. If the owner wants to choose the account, the contract needs a `userId` field (to confirm).
- AC-503's "documented ownership-verification procedure" is defined in S5 (OD-102); the screen promises only that support checks ownership first.
- The training store has no recovery code, so the link is hidden there.
