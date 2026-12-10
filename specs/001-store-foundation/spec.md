# Feature Specification: Installed Shell and Store Foundation

**Feature Branch**: `001-store-foundation`

**Created**: 2026-12-10

**Status**: Draft (planning; not approved for implementation)

**Input**: User description: "Slice S1 of the TindahanPOS: an offline-installable Windows desktop application that creates a merchant's own local business database. It covers first-run business, register and owner setup, local accounts with roles, lock/unlock and recovery, audited manager overrides, an append-only audit history, safe schema upgrades with pre-migration snapshots, single-instance protection, data-preserving uninstall/reinstall, and a diagnostics/support bundle. No selling yet."

**Governing artifacts**: [constitution v1.0.0](../../.specify/memory/constitution.md) · [product plan](../../docs/product-plan.md) · [architecture](../../docs/architecture.md) · [quality and release plan](../../docs/quality-release-plan.md)

## Scope

**In scope**: installation and first start on a clean PC; first-run setup (business, register, owner); a demo/training store kept apart from real trading and unavailable after fiscal activation; local accounts and the three roles; sign-in, lock and unlock; owner recovery; manager override; the audit history; schema creation and upgrade with safety snapshots; single-instance protection; starting with an unreadable, newer or damaged database; uninstall and reinstall that keep the data; diagnostics and the support bundle; a manual "Back up now" to a chosen folder with verification.

**Out of scope (later slices)**: **deleting a real store's business data** (moved to S5 under OD-105; it needs a constitution exception review because it would remove audit history); fiscal activation itself (S2/S5, the `store_meta.fiscal_status` field is reserved now); products, selling, shifts, receipts and printer/scanner setup (S2); inventory and returns (S3); scheduled/external backup rotation and **restore** (S4); signed production release pipeline and automatic update (S5); LAN host/client (S6).

**Dependencies**: the spike gates in [plan.md § Spike gates](plan.md#spike-gates) (the single canonical list). Fiscal research does not block this slice. The business identity fields it captures are stored and can be edited before fiscal activation.

## Actors

- **Installer user**: the person installing the application, who has Windows administrator rights for a per-machine install.
- **Owner**: the first account, with full permissions.
- **Manager**: has delegated authority to approve overrides and view the audit history.
- **Cashier**: signs in and locks/unlocks. Nothing to sell yet in S1.
- **System**: background behavior, such as idle lock, startup checks and migrations.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Install and set up a new store (Priority: P1)

An owner runs the offline installer on a clean Windows 11 PC with no internet. They launch the application, choose "Set up my store", and enter the business details, a register name and their own owner account. They write down the recovery code shown once, and arrive at the signed-in home screen. Alternatively they choose "Try the training store", which opens a clearly marked demo store that never mixes with real data.

**Why this priority**: Nothing else can happen until the product installs and a merchant database exists.

**Independent Test**: On clean Windows 11 x64 and Windows 10 22H2 x64 VMs with networking disabled, install, complete setup, restart the PC, and sign in as the owner.

**Acceptance Scenarios**:

1. **AC-101** **Given** a clean qualified PC with no network, **When** the installer runs to completion, **Then** the application is installed with Start-menu and desktop shortcuts, starts without downloading anything, and shows the welcome screen.
2. **AC-102** **Given** the welcome screen, **When** the owner completes setup with a business name, business address, register name, owner display name, username and a password that meets the policy, **Then** a new business store is created with a unique store identifier. The owner is signed in, a one-time recovery code is shown with an instruction to keep it offline, and an audit entry "store created" exists.
3. **AC-103** **Given** setup is interrupted (app closed or power cut) at any step before the final confirmation, **When** the application starts again, **Then** no half-created store or owner exists and setup restarts from the beginning with the entered values discarded.
4. **AC-104** **Given** the welcome screen (no real store yet), or Settings → Training while the real store's `fiscal_status` is `not_activated`, **When** the user opens the training store, **Then** a separate training store opens with a persistent "TRAINING – not real sales" banner. It is seeded with synthetic demo accounts (one per role, with credentials shown on its sign-in screen) that are unrelated to real-store users. Its data is stored apart from any real store, and an owner or manager of the real store can reset or delete it. *Fiscal constraint (FIS-13, RMO 24-2023): no training mode may exist on a deployed machine. Training is unavailable once the real store is fiscally activated, and activation (S2/S5) must delete the training data. Whether training may remain in an accredited build is OD-104.*
5. **AC-105** **Given** a store already exists on this PC, **When** the application starts, **Then** it opens the sign-in screen for that store and does not offer setup again.

---

### User Story 2 - Accounts, roles, sign-in and lock (Priority: P1)

The owner creates manager and cashier accounts. Staff sign in by picking their name and entering a password (owner/manager) or a PIN (cashier). The terminal locks itself after idle time, or when someone presses the lock shortcut. Every protected operation checks the acting person's role where the operation actually runs, not only in the screen.

**Why this priority**: Accountability and least privilege underpin every later money operation (constitution II).

**Independent Test**: Create one account per role. Verify the permission matrix below by attempting each operation as each role, through the UI and directly through the command interface.

**Acceptance Scenarios**:

1. **AC-201** **Given** the owner is signed in, **When** they create a cashier with a display name, username and 4–6 digit PIN, **Then** the cashier appears on the sign-in screen, and an audit entry records who created whom and with which role.
2. **AC-202** **Given** a cashier is signed in, **When** a request to create a user is sent to the trusted service (bypassing the UI), **Then** it is refused with a permission-denied result, nothing changes, and an audit entry "permission denied" records the actor and the operation.
3. **AC-203** **Given** any signed-in user, **When** there is no input for the idle lock period (default 5 minutes, configurable 1–30 by the owner) or the lock shortcut is pressed, **Then** the screen locks and hides business data. The same user unlocks with their secret, or a different user signs in, which ends the previous session.
4. **AC-204** **Given** a user enters a wrong secret 5 times in a row, **When** they try again, **Then** further attempts for that account are delayed (30 s, increasing to at most 5 min). The delay survives an application restart, and each failed attempt is audited without recording the secret.
5. **AC-205** **Given** the owner, **When** they deactivate a user or reset a user's PIN/password, **Then** that user's active session ends, the change is audited, and the user's past audit entries remain attributed to them.
6. **AC-206** **Given** only one active owner exists, **When** anyone attempts to deactivate or demote that owner, **Then** the action is refused with an explanation.
7. **AC-207** **Given** signed-in users, **When** the background service stops unexpectedly and restarts, **Then** all sessions end, the screen shows "The system restarted. Please sign in again.", no committed data is lost, and the restart is audited.

---

### User Story 3 - Manager override (Priority: P2)

A cashier attempts an action that their role does not allow. In S1 the demonstrable protected actions are "view audit history" and "change idle lock period". The UI offers "Ask a manager". A manager or owner enters their own credentials and a reason on the same screen. The single action is performed under the cashier's session, recorded with both people and the reason, and the manager is not left signed in.

**Why this priority**: The override pattern is reused by voids, refunds, price overrides and cash adjustments in later slices. It must be right before money exists.

**Independent Test**: As a cashier, trigger each S1 protected action; approve it with a manager; deny one with wrong credentials; check the audit entries.

**Acceptance Scenarios**:

1. **AC-301** **Given** a cashier session and a protected action, **When** a manager approves with valid credentials and a reason of at least 3 characters, **Then** exactly that one action executes. The audit entry records the requester, the approver, the action, the target, the reason and the time, and later actions still run as the cashier.
2. **AC-302** **Given** an override prompt, **When** the approver's credentials are wrong, belong to a cashier, or the prompt is cancelled, **Then** the action does not execute and a denied/cancelled override is audited.
3. **AC-303** **Given** an approved override, **When** the same approval is replayed (resubmitted), **Then** it is rejected. An approval is valid for one operation only, within 60 seconds.

---

### User Story 4 - Audit history (Priority: P2)

The owner and managers can view and filter the audit history by date, user and event type, and export it to a file. Nobody can edit or delete entries through the application. An integrity check can show whether the stored history was altered outside the application.

**Why this priority**: Constitution II requires it, and later disputes depend on it.

**Independent Test**: Generate events across US1–US3, filter and export them. Alter one stored entry with an external database tool, then run the integrity check.

**Acceptance Scenarios**:

1. **AC-401** **Given** audit entries exist, **When** a manager filters by user and date range, **Then** only matching entries are shown in time order, with actor, approver (if any), event, target, reason and result.
2. **AC-402** **Given** any role, **When** an edit or delete of an audit entry is attempted through any application command, **Then** no such command exists or it is refused.
3. **AC-403** **Given** an audit entry was altered or removed outside the application, **When** the integrity check runs (on demand, and at each startup), **Then** the check reports the first inconsistent entry and records an "audit integrity failure" event. The application stays usable, and the owner is warned.
4. **AC-404** **Given** an export request by the owner or a manager, **When** the export completes, **Then** the file contains the filtered entries and no secrets, and the export itself is audited.

---

### User Story 5 - Owner recovery (Priority: P2)

The owner forgot their password. On the sign-in screen they choose "Forgot owner password", enter the recovery code from setup, and set a new password. A new recovery code is issued and the old one stops working. Managers and cashiers who forget their secret are reset by the owner (managers by the owner only), so the recovery code is the only offline path to regain owner access. A signed-in owner can also re-issue the recovery code after re-entering their password, for example if the setup screen was lost before the code was written down.

**Why this priority**: A small shop locked out of its own till cannot trade. An offline product has no email reset.

**Independent Test**: Reset the owner password with the recovery code; confirm the old code is rejected afterwards; try a wrong code repeatedly.

**Acceptance Scenarios**:

1. **AC-501** **Given** a valid recovery code, **When** the owner sets a new password, **Then** the owner can sign in, a new one-time recovery code is shown, the old code no longer works, and the event is audited.
2. **AC-502** **Given** wrong recovery codes, **When** 5 consecutive attempts fail, **Then** recovery attempts are delayed in the same way as sign-in (AC-204).
3. **AC-504** **Given** a signed-in owner, **When** they re-enter their password and choose "Issue a new recovery code", **Then** a new code is shown once, the previous one is invalidated, and the event is audited.
3. **AC-503** **Given** the owner lost both password and recovery code, **When** they look for help, **Then** the application explains that no back door exists and that support can help only through the documented ownership-verification procedure (defined in S5). Business data remains intact on disk.

---

### User Story 6 - Data safety: startup checks, upgrades and single instance (Priority: P1)

Every start checks the business database: that it is readable, that its schema version is known, and that its integrity is intact. When a newer application version is installed, it makes a verified snapshot, then applies the schema changes as one unit. A failed upgrade leaves the previous data intact and explains what to do. Only one copy of the application can run on the PC. Uninstalling keeps the business data unless the owner separately and explicitly deletes it.

**Why this priority**: Constitution IV and the reliability invariants. Every later slice relies on safe persistence and upgrades.

**Independent Test**: Run the upgrade path from build N to N+1 with representative synthetic data. Inject a failure mid-migration, launch two instances, fill the disk, and uninstall and reinstall.

**Acceptance Scenarios**:

1. **AC-601** **Given** a store at schema version N, **When** version N+1 of the application starts, **Then** it creates a consistent snapshot, verifies it, applies all pending migrations as one unit, records the upgrade in the audit history, and opens normally.
2. **AC-602** **Given** a migration fails or power is lost during it, **When** the application starts again, **Then** the store is at version N with all prior data intact. The application shows "Upgrade could not be completed" with the snapshot location and next steps, and it does not trade in a partially upgraded state.
3. **AC-603** **Given** a database whose schema is newer than the application understands (downgrade), **When** the application starts, **Then** it refuses to open it and changes nothing, and it tells the user to install the newer version.
4. **AC-604** **Given** the database fails its integrity check or cannot be read, **When** the application starts, **Then** it opens in a restricted recovery mode. That mode only allows diagnostics, support-bundle export, and a copy of the damaged file for support. It never overwrites the damaged file.
5. **AC-605** **Given** the application is running, **When** a second launch occurs (any Windows user on that PC), **Then** the second launch brings the running window forward or explains that the application is already open under another Windows account. It never opens the database a second time.
6. **AC-606** **Given** the disk has less free space than the safety margin (default 500 MB), **When** the application starts or is about to write, **Then** it warns persistently. Below the critical margin (default 100 MB) it refuses new writes that could fail midway, with a clear message. No partial records are left.
7. **AC-607** **Given** the application is uninstalled through Windows, **When** uninstall completes, **Then** program files and shortcuts are removed and business data remains. Reinstalling the same or a newer version opens the existing store at sign-in.
8. **AC-608** *(Moved to S5; not delivered in S1.)* Deleting a real store's business data is not offered in S1. See OD-105 and constitution II: audit history must not be deletable through ordinary operational access.

---

### User Story 7 - Back up now (Priority: P2)

The owner chooses "Back up now", picks a folder (for example a USB drive), and receives a verified backup file whose name includes the store name and date. S4 adds scheduling, rotation and restore. S1 makes sure a consistent, verifiable copy can always be taken.

**Why this priority**: There is no real trading data in S1, but snapshots for upgrades use the same mechanism. Early field testing needs a way to hand data to support.

**Independent Test**: Back up while the application is in use, verify the file independently, and confirm it opens as an identical store in a scratch location using the verification tool.

**Acceptance Scenarios**:

1. **AC-701** **Given** the owner, **When** they back up to a writable folder, **Then** a single backup file is written, verified (integrity and record counts match the live store), and audited. The UI shows the path and size.
2. **AC-702** **Given** the destination is removed, full or read-only during backup, **When** the write fails, **Then** no partial file is left under the final name, the live store is unaffected, and the error says what to do.
3. **AC-703** **Given** a cashier, **When** they attempt a backup, **Then** it is refused (owner/manager only per the matrix).

---

### User Story 8 - Diagnostics and support bundle (Priority: P3)

An owner or manager opens "About & diagnostics". It shows the application version, schema version, store identifier, data location, free disk space, last integrity check and last backup. They can export a support bundle, a single file with recent logs, the configuration and the diagnostic results, with secrets and personal data removed. It can be shared with support.

**Why this priority**: Supportability for a product run by non-technical merchants. It can follow the core stories.

**Independent Test**: Export a bundle and scan it for credentials, recovery codes, PIN/password hashes and full customer data (none exist in S1, but the scan is automated for later slices).

**Acceptance Scenarios**:

1. **AC-801** **Given** owner/manager, **When** they export a support bundle, **Then** the file contains versions, environment summary, the last 7 days of application logs and diagnostic results, and no secret, hash or recovery code. The export is audited.
2. **AC-802** **Given** recovery mode (AC-604), **When** the user exports the bundle, **Then** it works without opening the damaged store for writing.

---

### Permission matrix (S1 operations)

| Operation | Owner | Manager | Cashier | Cashier + manager override |
|---|:-:|:-:|:-:|:-:|
| Sign in / lock / unlock own session | ✓ | ✓ | ✓ | – |
| Create / deactivate / change role of users | ✓ | ✗ | ✗ | ✗ |
| Reset cashier PIN | ✓ | ✓ | ✗ | ✗ |
| Reset manager password | ✓ | ✗ | ✗ | ✗ |
| Change own password / PIN | ✓ | ✓ | ✓ | – |
| Edit business/register details | ✓ | ✗ | ✗ | ✗ |
| Change idle lock period | ✓ | ✓ | ✗ | ✓ |
| View / filter audit history | ✓ | ✓ | ✗ | ✓ (view only, single session) |
| Export audit history | ✓ | ✓ | ✗ | ✗ |
| Back up now | ✓ | ✓ | ✗ | ✗ |
| Diagnostics view / support bundle | ✓ | ✓ | ✗ | ✗ |
| Recovery mode (no sign-in possible): diagnostics + support bundle | anyone at the PC; recorded in the machine audit file `%PROGRAMDATA%\TindahanPOS\machine-audit.log` (append-only, never rotated) | | | |
| Delete real-store business data | not in S1 (S5, OD-105) | ✗ | ✗ | ✗ |
| Open / reset / delete training store (`fiscal_status = not_activated` only) | ✓ | ✓ | ✗ | ✗ |

### Edge Cases

- Power is lost during setup, user creation, migration or backup. Each case returns to a consistent state (AC-103, AC-602, AC-702).
- The Windows clock is wrong or changed backwards. Audit entries keep their sequence order. The time anomaly is recorded, and the UI shows the PC time in Asia/Manila, plus a warning when the time jumped by more than 5 minutes against the last recorded entry.
- The data folder is not writable (permissions changed, antivirus quarantine). The application starts in recovery mode with a precise message, and it never falls back to a different silent location.
- Two Windows users on the same PC both launch the application (AC-605).
- The database was copied from another PC. Store identity is shown, and the copy opens as the same store. **Duplicate-till detection** (two PCs trading as the same store) is flagged for S4/S6 design and is not prevented in S1.
- The training store and a real store both exist. The active store is always visible, and training data can never be exported as real data.
- The display is scaled (100–150%) or at 1366×768. All S1 screens remain fully usable with no hidden controls.
- The keyboard only: every S1 flow is operable without a mouse.

## Requirements *(mandatory)*

### Functional Requirements

**Installation and lifecycle**
- **FR-001**: The product MUST install from a single offline installer on Windows 10 22H2 x64 and Windows 11 x64 without downloading runtimes or components.
- **FR-002**: Installation MUST be per-machine, with program files in the standard program location and business data in a machine-wide application-data location writable by the application's users.
- **FR-003**: Uninstall MUST remove program files and shortcuts and MUST preserve business data. S1 MUST NOT offer any way to delete a real store's business data (AC-608, OD-105).
- **FR-004**: Only one instance of the application MUST run per PC (AC-605).

**Setup and stores**
- **FR-010**: First-run setup MUST create the business profile (name, address, optional TIN, tax registration type marked "to be confirmed"), one register (name, number) and the owner account as **one atomic unit** (AC-103).
- **FR-011**: Each store MUST have a unique, immutable store identifier generated at creation and shown in diagnostics.
- **FR-012**: A training store MUST be stored separately from real stores, carry a persistent visible marker, use only its own synthetic accounts, and be impossible to promote to, merge into, or export as a real store. It MUST be unavailable when the real store's `fiscal_status` is anything other than `not_activated` (FIS-13, OD-104).

**Accounts and access**
- **FR-020**: The product MUST support owner, manager and cashier roles with the permission matrix above. Permissions MUST be enforced in the trusted service for every protected operation, independent of the UI.
- **FR-021**: Owner and manager secrets MUST be passwords of at least 8 characters. Cashier secrets MUST be 4–6 digit PINs. Secrets MUST be stored only as salted, slow, one-way hashes.
- **FR-022**: Failed authentication MUST apply the progressive delay in AC-204, persisted across restarts.
- **FR-023**: Sessions MUST lock on idle (owner-configurable 1–30 min, default 5) and on demand. The lock screen MUST hide business data.
- **FR-024**: The last active owner MUST NOT be deactivated or demoted (AC-206).
- **FR-025**: Owner recovery MUST use a one-time offline recovery code issued at setup and re-issued on each use (US5). No other bypass exists.
- **FR-026**: Manager override MUST authorize exactly one identified operation, expire after 60 s, be non-replayable, and record requester, approver, operation, target and reason (US3).

**Audit**
- **FR-030**: The product MUST append an audit entry for: store creation, sign-in success/failure, lock/unlock, user lifecycle and secret changes, permission denials, overrides (approved/denied/cancelled), setting changes, upgrades, integrity-check results, backups, exports, recovery-mode entry, and data deletion.
- **FR-031**: Audit entries MUST NOT be editable or deletable through any application operation. They MUST be tamper-evident, so that alteration outside the application is detectable (AC-403).
- **FR-032**: Audit entries MUST record actor, approver (if any), event type, target, reason (if any), result, the changed values (before/after, redacted of secrets) for setting and user changes (FIS-12), a monotonic sequence number, the PC time in UTC, and the Asia/Manila business time.
- **FR-033**: Audit entries MUST be retained for at least 5 years and never purged automatically (FIS-22 candidate).

**Persistence, upgrade and recovery**
- **FR-040**: Every start MUST verify readability, schema version and integrity before allowing normal use (AC-603, AC-604).
- **FR-041**: Schema upgrades MUST be preceded by a verified snapshot and applied as one unit. A failed upgrade MUST leave the previous version's data intact (AC-601, AC-602).
- **FR-042**: The product MUST refuse to open a database written by a newer schema (AC-603).
- **FR-043**: The product MUST enforce disk-space warning and critical margins (AC-606).
- **FR-044**: "Back up now" MUST produce a consistent, verified single-file backup without stopping use, and never leave a partial file under the final name (US7).
- **FR-045**: The product MUST keep at least the 3 most recent pre-migration snapshots and never delete the most recent one. Snapshot space counts toward the disk margins.

**Diagnostics**
- **FR-050**: Diagnostics MUST show application version, schema version, store identifier, data location, free space, last integrity check and last backup.
- **FR-051**: The support bundle MUST exclude secrets, hashes, recovery codes and personal data beyond user display names (AC-801). It MUST work in recovery mode (AC-802).
- **FR-052**: Every build MUST carry a unique version and build identifier, shown in diagnostics and recorded with each upgrade, to support version control for accreditation (FIS-28).

**Accessibility and usability**
- **FR-060**: All S1 screens MUST be fully operable by keyboard, with a visible focus indicator, accessible names, and WCAG 2.2 AA text contrast, at 1366×768 and display scaling from 100% to 150%.
- **FR-061**: Error messages MUST say what happened and what to do next, in plain English, without technical codes as the primary text. A code may be shown secondarily for support.
- **FR-062**: S1 keyboard shortcuts MUST include Ctrl+L (lock), Ctrl+Shift+U (switch user) and Alt+M ("Ask a manager" on a permission-denied prompt), shown on their buttons (DESIGN.md keyboard map).

### Key Entities

- **Store**: a merchant's business. Identifier, business name, optional trade name, address, optional TIN and 5-digit branch code, optional RDO code, tax registration type (unconfirmed in S1), fiscal status (`not_activated` in S1), training flag, created time. The fiscal fields are reserved now to avoid a re-entry flow in S2 (FIS-29).
- **Register**: a till within a store. Identifier, name, number. S1 has exactly one per store.
- **User**: a person with access. Identifier, display name, username, role, secret hash, active flag, failed-attempt state.
- **Session**: one user's signed-in period on a register. Start, end, end reason. Lock and unlock events are recorded in the audit history, not in the session row.
- **Override approval**: one-time authorization. Requester, approver, operation, target, reason, expiry, consumed flag.
- **Audit entry**: an append-only event as in FR-032, linked by a tamper-evidence chain.
- **Schema version / migration record**: the applied version, time, application version, and snapshot reference.
- **Backup record**: the file name, destination, size, verification result and time.
- **Recovery code**: a one-time owner recovery secret (stored as a hash).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On the reference PC (see the quality plan), an owner with no help completes install and setup to the first signed-in screen in under 10 minutes, with networking disabled.
- **SC-002**: Cold start to the sign-in screen takes under 5 seconds, and unlocking takes under 1 second, on the reference PC with a store holding 1 year of synthetic audit history (~250,000 entries).
- **SC-003**: Across 20 forced power-off cycles during setup, user creation, migration and backup, there are 0 corrupted stores, 0 partial owners, and 0 partial backups under final names.
- **SC-004**: 100% of matrix cells are verified by automated tests calling the trusted service directly, including every ✗ cell.
- **SC-005**: An upgrade from build N to N+1 on representative synthetic data preserves 100% of records (counts and checksums match), and an injected migration failure leaves build-N data byte-identical.
- **SC-006**: Every S1 flow is completed keyboard-only in usability testing by 3 of 3 non-technical testers.

## Assumptions

- The owner of a per-machine install has Windows administrator rights once, during installation. Daily use runs as a standard Windows user.
- The PC is dedicated to the store and is not domain-joined. Windows clock and timezone may be wrong, and the application tolerates this as described above.
- English UI in S1 (PD-11).
- The TIN and tax registration type are optional in S1. They become required before fiscal activation (S2/S5) once fiscal rules are validated.
- One register per store until S6.
- Synthetic test data only. No real merchant data in development.

## Open Decisions

| ID | Decision | Default used here | Evidence needed |
|---|---|---|---|
| UD-02 | Who registers the POS with BIR | Not needed for S1 | Qualified PH tax review |
| OD-101 | Cashier PIN length 4 vs 6 | 4–6 configurable per user | Pilot merchant feedback |
| OD-102 | Support ownership-verification procedure (AC-503) | Documented in S5 | Support process design |
| OD-103 | Duplicate-till detection for copied databases | Flagged; not prevented in S1 | S4/S6 design |
| OD-104 | May a training store coexist on a PTU-registered machine (FIS-13)? | Disabled after fiscal activation | Qualified PH tax review / RDO |
| OD-105 | Should a real store's data ever be deletable in-app, given constitution II and 5-year retention (FIS-22)? | Not offered in S1. An S5 procedure needs an approved constitution exception, a verified archive that the product can restore (S4), and a non-rotating deletion record | Qualified PH tax review |
| OD-106 | Does each build that changes the DB, reports or features count as a "major enhancement" needing re-accreditation (FIS-28)? | Treat every release as possibly needing it; keep a build/version ledger | Qualified review; affects the release cadence in ADR-0001 |
