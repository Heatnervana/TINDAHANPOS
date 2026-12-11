# Command contract: 001 Store Foundation

The envelope and status semantics are in [architecture §4](../../../docs/architecture.md#4-command-contract). Schemas will live in `packages/contracts` (zod); this file is the reviewed source they must match. `W` = write command (requires `opId`, idempotent). `R` = read-only query.

| Command | Kind | Roles (see spec matrix) | Payload | Result | Rejection codes | Spec |
|---|---|---|---|---|---|---|
| `app.status` | R | none (pre-auth) | – | `{ mode: starting\|noStore\|ready\|training\|recovery\|refused\|upgradeFailed, store?, appVersion, schemaVersion, diskState, problem?, auditIntegrity?: {firstBadSeq} }` | – | US1, US6, AC-403 |
| `setup.createStore` | W | none, allowed only in `noStore` | `{ business: {name,address,tin?}, register: {name,number}, owner: {displayName,username,password} }` | `{ storeId, recoveryCode }` (code shown once; the replay result omits it and returns `recoveryCodeShown: true`) | `VALIDATION`, `ALREADY_SET_UP`, `DISK_CRITICAL` | AC-102/103 |
| `setup.openTraining` | W | none on the welcome screen; owner/manager from Settings; only while the real store's `fiscal_status = not_activated` | `{}` | `{ storeId, demoAccounts[] }` | `TRAINING_UNAVAILABLE` | AC-104 |
| `training.reset` | W | owner, manager of the real store; `fiscal_status = not_activated` | `{ storeId }` | `{}` | `PERMISSION_DENIED`, `NOT_TRAINING`, `TRAINING_UNAVAILABLE` | AC-104 |
| `auth.listUsers` | R | none (sign-in screen) | – | `[{ userId, displayName, role, secretKind }]` (active only) | – | US2 |
| `auth.signIn` | W | – | `{ userId, secret }` | `{ session, user, permissions[] }` | `BAD_CREDENTIALS`, `LOCKED_OUT{retryAfterSec}` | AC-204 |
| `auth.lock` | W | any session | – | `{}` | – | AC-203 |
| `auth.unlock` | W | locked session's user, or another user (= switch) | `{ userId, secret }` | `{ session }` | `BAD_CREDENTIALS`, `LOCKED_OUT` | AC-203 |
| `auth.signOut` | W | any session | – | `{}` | – | |
| `auth.changeOwnSecret` | W | any session | `{ current, next }` | `{}` | `BAD_CREDENTIALS`, `VALIDATION` | matrix |
| `auth.recoverOwner` | W | none | `{ recoveryCode, newPassword }` | `{ newRecoveryCode }` | `BAD_RECOVERY_CODE`, `LOCKED_OUT` | US5 |
| `user.create` | W | owner | `{ displayName, username, role, secret }` | `{ userId }` | `PERMISSION_DENIED`, `VALIDATION`, `USERNAME_TAKEN` | AC-201/202 |
| `user.update` | W | owner | `{ userId, displayName?, role? }` | `{}` | `PERMISSION_DENIED`, `LAST_OWNER` | AC-206 |
| `user.setActive` | W | owner | `{ userId, active }` | `{}` | `PERMISSION_DENIED`, `LAST_OWNER` | AC-205/206 |
| `user.resetSecret` | W | owner (any); manager (cashier PIN only) | `{ userId, newSecret }` | `{}` | `PERMISSION_DENIED`, `VALIDATION` | AC-205 |
| `override.request` | W | any session | `{ operation, target, requestHash, approver: {userId, secret}, reason }` | `{ approvalId, expiresUtc }` | `BAD_CREDENTIALS`, `APPROVER_NOT_PERMITTED`, `SELF_APPROVAL`, `VALIDATION` | US3 |
| `settings.update` | W | owner (business, register, idle lock); manager (idle lock only); cashier with `approvalId` (idle lock only) | `{ business?: {name,tradeName?,address,tin?,branchCode?,rdoCode?}, register?: {name,number}, idleLockMinutes?, approvalId? }` | `{}` | `PERMISSION_DENIED`, `VALIDATION`, `APPROVAL_INVALID\|EXPIRED\|USED` | matrix, AC-301/303 |
| `audit.query` | R | owner, manager; cashier with `approvalId` | `{ from?, to?, userId?, events?[], page, approvalId? }` | `{ entries[], nextPage? }`; each entry `{ seq, atUtc, businessTime, clockAnomaly, actorUserId, actorName, approverUserId, approverName, event, target, reason, result, detail }`, oldest first, 100 per page | `PERMISSION_DENIED`, `APPROVAL_INVALID\|EXPIRED` | AC-401, AC-301. `from` inclusive, `to` exclusive (UTC); `userId` matches the actor or the approver. A cashier's approval covers **one filter**, and paging through it within 60 s of approval; it is consumed by `approval_id`, with no `opId` needed |
| `audit.export` | W | owner, manager | `{ filter, destinationPath }` | `{ path, count }` | `PERMISSION_DENIED`, `DEST_UNWRITABLE` (folder missing, file exists, write failed; audited `audit.exported` result `failed`) | AC-404. UTF-8 CSV with a byte order mark: seq, business_time, at_utc, clock_anomaly, actor and approver id and name, event, target, reason, result, detail (JSON), hash. Text a spreadsheet would run as a formula starts with `'`. Written as `<name>.partial`, flushed, then renamed; an existing file is never replaced. A training store's file name starts with `TRAINING-` (the returned `path` says so). The file is written inside the command's transaction, before the commit |
| `audit.verifyChain` | W | owner, manager | – | `{ ok, firstBadSeq? }` | `PERMISSION_DENIED` (writes `integrity.ok` / `audit.chain_failed`) | AC-403. The chain is also checked at every start (whole chain, read-only, before the store opens); a failure is recorded once per start as `audit.chain_failed` (`detail.when: startup`) and `app.status.auditIntegrity` is set until a later check passes. A store that fails SQLite's own check records `integrity.failed` in `machine-audit.log` |
| `backup.now` | W | owner, manager | `{ destinationDir }` | `{ path, sizeBytes, verified: true }` | `PERMISSION_DENIED`, `DEST_UNWRITABLE`, `DEST_FULL`, `VERIFY_FAILED` | US7 |
| `diag.summary` | R | owner, manager; in recovery mode anyone at the PC | – | FR-050 fields | – | US8 |
| `diag.exportBundle` | W | owner, manager; in recovery mode anyone at the PC (recorded in `machine-audit.log`) | `{ destinationDir }` | `{ path }` | `DEST_UNWRITABLE` | AC-801/802 |
| `training.delete` | W | owner, manager of the real store; `fiscal_status = not_activated` | `{ storeId }` | `{}` | `PERMISSION_DENIED`, `NOT_TRAINING`, `TRAINING_UNAVAILABLE` | AC-104 |
| `auth.reissueRecoveryCode` | W | owner + password re-auth | `{ password }` | `{ recoveryCode }` (shown once; never stored in `operation_result`) | `BAD_CREDENTIALS` | AC-504 |
| `session.touch` | R* | any session | – | `{}` | – (not audited; throttled to at most 1 per 15 s; resets the idle timer, research R-6) | AC-203 |
| `override.cancel` | W | any session | `{ operation, target }` | `{}` | – (audits `override.cancelled`) | AC-302 |
| `op.status` | R | session of the original actor | `{ opId }` | `{ known: false }` or `{ known: true, response }` (the stored response envelope) | – | arch §6 |
| `settings.get` | R | any session | – | `{ business: {name, tradeName, address, tin, branchCode, rdoCode}, register: {name, number}, idleLockMinutes }` (absent values are `null`) | – | T042c. Added in Phase 4: the Settings screen needs the current values |
| `user.list` | R | owner | – | `[{ userId, displayName, username, role, secretKind, active }]`, inactive users included | `PERMISSION_DENIED` | AC-205. Added in Phase 4: reactivating a user needs the inactive ones |

## Sessions (Phase 4, research R-6)
- `auth.signIn` and a switching `auth.unlock` return a session token: 256 random bits, held only in service memory, bound to the window it was issued to. The client sends it as the envelope's `session` on every later request.
- A command that needs a session and gets none answers `NOT_SIGNED_IN`; a locked session answers `SESSION_LOCKED`; an ended one answers `SESSION_ENDED` with `details.reason` (`signout`, `switch`, `deactivated`, `secret_reset`, `restart`). A token the service does not know comes from before a restart, so it gets `reason: 'restart'` (AC-207). All three are retryable and never stored: after signing in or unlocking, the same request is sent again with the same `opId`.
- `app.status.problem` (US6, T048) says why no store is open, in `recovery`, `refused` and `upgradeFailed`: `{ reason, storeFile?, snapshotPath?, freeBytesNeeded?, fromVersion?, toVersion? }`. Reasons: `storeMissing`, `configUnreadable`, `busy` (another program holds the file; retryable, not damage), `diskFull` (the disk filled while opening or upgrading), `unwritable`, `unreadable` (also an empty or version-0 file, or one without a migration ledger), `integrity`, `checksum`, `storeMismatch` (store_meta kind or store id differs from machine.json; checked read-only before any upgrade), `startFailed` (an app fault; after a finished upgrade it carries `fromVersion`, `toVersion` and `snapshotPath`, and the screen does not say the data is unchanged) (→ recovery); `newerSchema` (→ refused); `diskSpace` (with `freeBytesNeeded`: snapshot + critical margin + room for the migration's writes, `upgradeNeededBytes` in `jobs/disk.ts`), `snapshot`, `migration` (with `snapshotPath`) (→ upgradeFailed). `refused` is the data-model state for a store written by a newer app; before T048 it was reported as `recovery`. In these three modes only `app.status` is answered; every other command, `op.status` and `session.touch` included, gets `NOT_ALLOWED_IN_MODE`. `starting` (Phase 5 review 3): the service is ready and windows connect at once, while the store is still being opened at start (an upgrade can take minutes); `app.status` answers `starting` between the open's steps (each SQLite step is synchronous, so a long integrity check or migration delays the answer); every other request waits and is answered in order once the store is open. The window shows "Opening the store" and asks again every second; a status query that times out at start is retried (up to 15 minutes) instead of reporting the service unavailable. A lock, full disk or file fault met during the migration itself is reported as that reason in `recovery` (nothing changed), not as a failed upgrade.
- Public commands (no session): `app.status`, `auth.listUsers`, `auth.signIn`, `session.touch`, and `setup.*` before a store exists. `auth.lock`, `auth.unlock`, `auth.signOut` and `op.status` also accept a locked session. Everything else needs an unlocked one, then the role check of the matrix.
- A write identical to one already stored (same `opId`, type and payload) gets its stored answer before the session check, so a command that committed just before a restart or a lock still returns its result. A different payload, or a new `opId`, meets the session check first.
- `op.status` answers `known: true` only to the user who sent the command (`operation_result.actor_user_id`, migration 0002); everyone else, and commands sent without a session, get `known: false`.
- Opening the training store from Settings ends the opener's real-store session (`end_reason = switch`, audited `session.ended`). A window whose connection closes ends its sessions as a sign-out (`session.ended {reason: signout, cause: windowClosed}`).
- A refused permission is audited (`permission.denied`, with the operation) and stored like any refusal. A wrong secret counts toward the delay and is audited, without the secret; `BAD_CREDENTIALS` is stored, `LOCKED_OUT` (retryable, `details.retryAfterSec`) is not.
- `user.update` refuses a role change between cashier (PIN) and owner/manager (password) with `VALIDATION`: the account would have the wrong kind of secret. The person gets a new account instead.
- Overrides (US3): `requestHash` = SHA-256 (hex) of `canonicalJson({operation, payload})`, where `payload` is the exact payload the approved command will carry, minus `approvalId` (and minus `page` for `audit.query`); the domain package's `approvalSubject` builds it, so the window and the service hash the same bytes. Overridable today: `settings.update` (target `setting:idle_lock_minutes`, only the idle lock) and `audit.query` (target `audit`). The approver must hold the permission, be active, not be the requester, and give their own secret (wrong secrets count toward their lockout); every refusal is audited `override.denied` with its code. An approval lasts 60 s and belongs to one requester and one payload. A write uses it once (`consumed_op_id` = the command's opId; a retry with the same opId returns the stored result); another use answers `APPROVAL_USED`. A mismatch (other operation, target, payload or requester, or unknown id) answers `APPROVAL_INVALID`; a late use `APPROVAL_EXPIRED`. First use audits `override.used` with actor, approver and reason; the approved command's own entry also carries `approverUserId` and `reason`.
- The service emits `session.locked` (idle lock) and `session.ended` (deactivated, secret reset, and to every window that connects after a restart) to the affected window.

**No command exists** to update or delete audit entries (AC-402), or to delete a real store (AC-608 moved to S5).

## Idempotency result redaction (`operation_result.result_json`)
- Secrets are **never** stored: session tokens, recovery codes and passwords.
- `setup.createStore`, `auth.recoverOwner` and `auth.reissueRecoveryCode`: a replay returns `{ replayed: true, recoveryCodeShown: true }`. If the client never displayed the code, the owner uses `auth.reissueRecoveryCode` after signing in.
- `auth.signIn` and `auth.unlock`: a replay returns `{ replayed: true }` with **no token**. The client must sign in again with a fresh `opId`.
- All other commands store their full (non-secret) result.
- `R*` = no `opId`, no `operation_result` row.
- `operation_result.request_hash` is computed with every secret field masked (passwords, PINs, recovery codes; the list is `SECRET_PATHS` in `@tindahanpos/contracts`, and a contract test fails if a secret-looking field is missing from it). An unsalted SHA-256 of a payload holding a PIN could otherwise be brute-forced from a copied DB.
- **Before a store exists** there is no database to hold `operation_result`. `setup.createStore` writes its row into the new store, in the same transaction as the store itself, so once the store is open a retry with the same `opId` replays from it. A refusal before that point (`VALIDATION`, `ALREADY_SET_UP`, `DISK_CRITICAL`) is not stored; a retry gets the same answer. `setup.openTraining` from the welcome screen stores no row either: it always reopens the one training store, so a retry cannot create a second one.
The preload allow-list is exactly the set of `type` values above. Any other type is refused by the preload, and again by the service. Main brokers the MessagePort and never sees commands (research R-1).

## Envelope and service codes
These can come back from any command, in addition to the rejection codes above:

| Code | Status | Meaning |
|---|---|---|
| `VALIDATION` | rejected | Malformed envelope (missing `opId` on a write, `opId` on a query, wrong `v`, extra fields) or payload |
| `UNKNOWN_COMMAND` | rejected | `type` is not in the allow-list |
| `OP_ID_CONFLICT` | rejected | The `opId` was already used for a different request (architecture §4) |
| `PAYLOAD_TOO_LARGE` | rejected | The serialized request is over 64 KiB |
| `NOT_ALLOWED_IN_MODE` | rejected | The command is not available in the current mode (for example, no store yet) |
| `DISK_CRITICAL` | rejected, retryable | Writes are refused before BEGIN; nothing is stored, so the same `opId` can succeed later |
| `STALE_VERSION` | rejected | Reserved (architecture §4); used from S2 |
| `SERVICE_UNAVAILABLE` | error, retryable | The service is restarting or did not answer; retry with the same `opId` or ask `op.status` |
| `INTERNAL` | error, retryable | Unexpected failure; nothing was committed |

Codes for sessions (not signed in, locked) are added with the US2 tests that need them.

## Events (service → renderer)
`session.locked` (idle), `session.ended{reason}`, `disk.state{ok|warning|critical}`, `audit.integrityFailure`, `job.progress{kind,pct}`.

## Audit event codes (FR-030)
`store.created`, `training.opened`, `training.reset`, `auth.signin`, `auth.signin_failed`, `auth.locked_out`, `session.locked`, `session.unlocked`, `session.ended`, `auth.recovery_used`, `auth.recovery_failed`, `user.created`, `user.updated`, `user.activated`, `user.deactivated`, `user.secret_reset`, `user.secret_changed`, `permission.denied`, `override.approved`, `override.denied`, `override.cancelled`, `override.used`, `settings.changed`, `schema.upgraded`, `schema.upgrade_failed`, `integrity.ok`, `integrity.failed`, `audit.chain_failed`, `audit.exported`, `backup.created`, `backup.failed`, `diag.bundle_exported`, `recovery_mode.entered`, `clock.anomaly`, `service.restarted`, `auth.signout`, `auth.recovery_reissued`, `training.deleted`, `register.updated`.

`integrity.failed` = SQLite `integrity_check` failure; `audit.chain_failed` = hash-chain mismatch (AC-403). In recovery mode, events go to `machine-audit.log` with the same codes. Task T057a asserts that this list and FR-030 match.
