---
description: "Task list for 001 Store Foundation"
---

# Tasks: Installed Shell and Store Foundation

**Input**: Design documents from `/specs/001-store-foundation/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/commands.md, quickstart.md

**Tests**: **Required.** The constitution's Development Workflow requires verified failure cases for permissions and transaction state, and spec SC-003 to SC-006 need automated evidence. Within each story, test tasks come before implementation tasks and must fail first.

**Status**: NOT STARTED. Implementation is blocked until the owner approves plan.md and the Phase 0 spikes pass.

**Organization**: Tasks are grouped by user story so each story can be implemented and tested on its own.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: US1–US8 from spec.md
- Evidence for each completed task goes in `specs/001-store-foundation/evidence/` (link it when ticking)

## Path Conventions

Monorepo per plan.md: `apps/desktop/src/{main,preload,renderer}`, `packages/{contracts,domain,service,store-sqlite}/src`, `packages/store-sqlite/migrations`, `tests/e2e`, `tools/{fault,fixtures}`.

---

## Phase 0: Blocking spikes (throwaway code under `spikes/`, never merged into apps/packages)

- [ ] T001 SPK-01: a packaged better-sqlite3 13 loads in an NSIS per-machine build on clean Win11 (main + utilityProcess). Record evidence in `specs/001-store-foundation/evidence/spk-01.md`. *PASSED on the dev PC 2026-12-10, including a per-machine install into Program Files ([evidence](evidence/spk-01.md)); open: clean Win10/11 VMs*
- [ ] T002 SPK-05: utilityProcess responsiveness and crash-restart behavior. Evidence in `evidence/spk-05.md`. *PASSED on the dev PC 2026-12-10 with the worker-thread amendment ([evidence](evidence/spk-05.md)); open: ENV-B timing*
- [ ] T003 SPK-15: fuses, ASAR integrity, CSP and navigation lockdown with an unpacked `.node`. Evidence in `evidence/spk-15.md`. *PASSED on the dev PC 2026-12-10 with the app:// and native-hash amendments ([evidence](evidence/spk-15.md)); open: clean-VM repeat*
- [ ] T076 SPK-03: commit durability under `synchronous=FULL` with `taskkill /F` and VM power-off ×50, plus the commit latency p50/p95 on ENV-B. Evidence `evidence/spk-03.md` (gate G-B; may run in parallel with Phase 1)
- [ ] T004 Record the outcome in docs/adr/0001-desktop-stack.md (Accept, or Amend with the fallback) and update docs/handoff.md

**Checkpoint**: gate G-A in [plan.md § Spike gates](plan.md#spike-gates) passed, and ADR-0001 accepted for the core stack (its printing section waits for gate G-C in S2). Only then start Phase 1.

---

## Phase 1: Setup (Shared Infrastructure)

- [x] T005 Create the npm-workspaces root, a build-identifier scheme (version + git SHA + build number, FR-052), `package.json`, `tsconfig.base.json`, `.gitignore`, `.editorconfig`, `.gitattributes` (eol rules), and the workspace folders per plan.md — ✅ [evidence](evidence/setup.md)
- [x] T006 Scaffold `apps/desktop` with electron-vite 6 (React + TS) and pin exact versions from ADR-0001 in the lockfile. The coordinator owns the lockfile — ✅ [evidence](evidence/setup.md)
- [x] T007 [P] Configure ESLint, including a rule forbidding `electron` imports in `packages/**` and a rule forbidding `/` on identifiers typed as money outside `packages/domain` (prepares ADR-0002). Configure Prettier — ✅ [evidence](evidence/setup.md)
- [x] T008 [P] Configure Vitest workspaces for `packages/*` and Playwright `_electron` in `tests/e2e` — ✅ [evidence](evidence/setup.md)
- [ ] T009 [P] Create `apps/desktop/electron-builder.yml`: nsis, per-machine, `oneClick:false`, `asarUnpack: ["**/*.node"]`, `npmRebuild:false`; and `apps/desktop/build/installer.nsh` creating `%PROGRAMDATA%\TindahanPOS` with Users-Modify ACL and keeping data on uninstall (FR-002, FR-003) — *Built and fuses verified ([evidence](evidence/setup.md)); open: confirm the data-folder ACL and keep-on-uninstall with an elevated install*
- [x] T010 [P] Create `tools/fixtures/generate.ts`, a synthetic dataset generator (users, 250k audit entries) for SC-002 and SC-005 — ✅ [evidence](evidence/setup.md)

---

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ No user story starts before this phase passes its tests.**

### Tests first
- [x] T011 [P] Contract tests for the envelope, the error codes and every command schema in `packages/contracts/test/commands.test.ts` (contracts/commands.md) — ✅ [evidence](evidence/phase2.md)
- [x] T012 [P] Persistence tests in `packages/store-sqlite/test/pragmas-triggers.test.ts`: WAL/FULL/foreign_keys set; UPDATE/DELETE on `audit_entry` aborts (data-model.md `audit_entry`); `operation_result.op_id` uniqueness (data-model.md `operation_result.op_id`) — ✅ [evidence](evidence/phase2.md)
- [x] T013 [P] Service tests for idempotency in `packages/service/test/idempotency.test.ts`: a replay returns the stored result; the same `opId` with a different hash → `OP_ID_CONFLICT` (data-model.md `operation_result.request_hash`); `op.status` for known and unknown ids — ✅ [evidence](evidence/phase2.md)
- [x] T014 [P] Audit-chain tests in `packages/store-sqlite/test/audit-chain.test.ts`: canonicalization, genesis hash, an edit detected at the correct seq (data-model.md `audit_entry.prev_hash`, `audit_entry.hash`, `audit_entry.seq`) — ✅ [evidence](evidence/phase2.md)

### Implementation
- [x] T015 `packages/contracts/src`: envelope, zod schemas for all commands in contracts/commands.md, error codes, event types — ✅ [evidence](evidence/phase2.md)
- [x] T016 `packages/store-sqlite/src/connection.ts`: open with the R-2 pragmas, `BEGIN IMMEDIATE` helper, read-only open — ✅ [evidence](evidence/phase2.md)
- [x] T017 `packages/store-sqlite/migrations/0001_foundation.sql`: every table in data-model.md with CHECK constraints for `store_meta.kind`, `store_meta.idle_lock_minutes` (1–30), `app_user.role`, `app_user.secret_kind`, `app_user.username` length, `register.number` (1–99), `override_approval.reason` length, `audit_entry.result`, `operation_result.status`, `backup_record.kind`; plus the append-only triggers. Also cite and enforce `app_user.display_name` (1–60), `register.name` uniqueness, `register.active` (exactly one in S1), `store_meta.currency` (`PHP`), `store_meta.timezone` (`Asia/Manila`), `store_meta.tax_registration`, `store_meta.fiscal_status` (`not_activated`), `store_meta.branch_code` (5 digits), `recovery_code.code_hash` (one unconsumed code: partial unique index), `audit_entry.event` (code list), and `override_approval.operation`/`target`/`request_hash` NOT NULL — ✅ [evidence](evidence/phase2.md)
- [x] T018 `packages/store-sqlite/src/migrate.ts`: checksum ledger (data-model.md `schema_migration.checksum`), downgrade refusal, single-transaction apply (research R-3). The snapshot hook arrives in T049 — ✅ [evidence](evidence/phase2.md)
- [x] T019 `packages/store-sqlite/src/audit.ts`: append with chain (research R-7) and clock-anomaly flag (data-model.md `audit_entry.clock_anomaly`, research R-11) — ✅ [evidence](evidence/phase2.md)
- [x] T020 `packages/service/src/bus.ts`: command bus doing validate → authorize → execute in a transaction → audit → `operation_result`, plus `op.status` — ✅ [evidence](evidence/phase2.md)
- [x] T021 `packages/service/src/host.ts`: utilityProcess / plain Node entry and the MessagePort protocol (research R-1) — ✅ [evidence](evidence/phase2.md)
- [x] T022 `apps/desktop/src/main`: single-instance lock plus the `instance.lock` file (research R-8), window security options, navigation/permission handlers, IPC router with sender check and payload cap, and fuses in `afterPack` — ✅ [evidence](evidence/phase2.md) (port broker per R-1; R-8 via named pipe + `instance.lock` holder record; fuses via electron-builder `electronFuses`. Second-Windows-user check (AC-605) is on ENV-A)
- [x] T023 `apps/desktop/src/preload/index.ts`: frozen `pos.invoke`/`pos.on` with the command allow-list generated from packages/contracts — ✅ [evidence](evidence/phase2.md)
- [x] T024 `packages/service/src/jobs/disk.ts`: disk-margin checks before writes (research R-9; FR-043) — ✅ [evidence](evidence/phase2.md)
- [x] T025 `packages/service/src/log.ts`: JSON-lines logger with a redaction allow-list and 14-day rotation (research R-13) — ✅ [evidence](evidence/phase2.md)

**Checkpoint**: T011–T014 green, and the app opens an empty window that reaches the service through `app.status`. ✅ Met 2026-12-10 ([evidence](evidence/phase2.md))

---

## Phase 3: User Story 1 - Install and set up a new store (P1) 🎯 MVP

**Goal**: offline install → atomic setup → owner signed in; separate training store.
**Independent Test**: spec US1 on ENV-A with networking disabled.

### Tests first
- [x] T026 [P] [US1] Service tests in `packages/service/test/setup.test.ts` (also `app_user.display_name`, `store_meta.currency`, `store_meta.timezone`): AC-102 (store + register + owner + recovery code + audit `store.created`); `ALREADY_SET_UP`; validation of `store_meta.business_name`, `store_meta.address`, `register.name`, `register.number`, `app_user.username`, and password policy (data-model.md fields) — ✅ [evidence](evidence/us1-setup.md)
- [x] T027 [P] [US1] Fault test in `tools/fault/setup.fault.ts`: kill at each step of research R-4 ×20 → no partial store (AC-103, SC-003) — ✅ [evidence](evidence/us1-setup.md)
- [x] T027a [P] [US2] Fault test in `tools/fault/user-create.fault.ts`: kill during `user.create` ×20 → no partial user (SC-003). Done 2026-12-10: 4 kill points ×20 + 20 random, retry with the same opId creates the user once [evidence](evidence/us2-accounts.md)
- [ ] T027b [US6] VM power-off runs on ENV-A for setup, user creation, migration and backup (20 cycles each; SC-003). Evidence in `evidence/power-off.md`
- [x] T028 [P] [US1] Training isolation test in `packages/service/test/training.test.ts`: `store_meta.kind` immutable; `TRAINING-` file naming; demo accounts only; `training.delete`; `TRAINING_UNAVAILABLE` when `store_meta.fiscal_status` ≠ `not_activated` (AC-104, FR-012, FIS-13, OD-104, research R-12) — ✅ [evidence](evidence/us1-setup.md)
- [x] T029 [P] [US1] E2E `tests/e2e/us1-setup.spec.ts`: welcome → setup → home; restart → sign-in (AC-102, AC-105), keyboard-only (file is `tests/e2e/specs/us1-setup.spec.ts`) — ✅ [evidence](evidence/us1-setup.md)

### Implementation
- [x] T030 [US1] `packages/service/src/commands/setup.ts`: `setup.createStore` with pending-folder + atomic rename + machine.json temp-rename (research R-4; data-model.md `store_meta.setup_completed`, `store_meta.store_id`) — ✅ [evidence](evidence/us1-setup.md)
- [x] T031 [US1] `packages/service/src/commands/training.ts`: `setup.openTraining` (seeds demo accounts), `training.reset`, `training.delete`, gated on `fiscal_status` — ✅ [evidence](evidence/us1-setup.md)
- [x] T032 [US1] `packages/service/src/commands/app-status.ts`: modes noStore/ready/training/recovery/upgradeFailed (minimal store open in the host; full startup is T048) — ✅ [evidence](evidence/us1-setup.md)
- [x] T033 [US1] Renderer screens in `apps/desktop/src/renderer/features/setup/`: welcome, business, register, owner, recovery-code confirmation, training banner — ✅ [evidence](evidence/us1-setup.md)
- [ ] T034 [US1] Installer shortcuts and first-launch behavior verified on ENV-A (AC-101). Evidence in `evidence/us1-install.md`

**Checkpoint**: US1 independently demonstrable. ⏳ Dev build 2026-12-10 ([evidence](evidence/us1-setup.md)): setup, recovery code, training and restart-to-sign-in work. Still open: T034 and T027b (ENV-A VMs). The owner is signed in after setup since Phase 4.

---

## Phase 4: User Story 2 - Accounts, roles, sign-in and lock (P1)

**Goal**: three roles, matrix enforced in the service, PIN/password, idle lock, progressive delay.
**Independent Test**: every permission-matrix cell through the service and the UI.

### Tests first
- [x] T035 [P] [US2] Matrix test in `packages/service/test/permissions.matrix.test.ts`, generated from the spec matrix: every cell including ✗ cells (SC-004, AC-202). Done 2026-12-10 for every cell whose command exists ([evidence](evidence/us2-accounts.md)); the 25 cells of US3/US4/US7/US8 commands are `it.todo` and are completed with those stories
- [x] T036 [P] [US2] Auth tests in `packages/service/test/auth.test.ts`: scrypt encode/verify (research R-5; data-model.md `app_user.secret_hash`); progressive delay persisted across restart (AC-204; `app_user.failed_count`, `app_user.locked_until_utc`); last-owner guard (AC-206; `app_user.active`); session end on deactivate/reset (AC-205; `session.end_reason`); service restart ends all sessions with the restart notice (AC-207) Done 2026-12-10: [evidence](evidence/us2-accounts.md).
- [x] T037 [P] [US2] Idle-lock tests in `packages/service/test/idle.test.ts`: service-side timer with fake clock; heartbeat throttling (research R-6; `store_meta.idle_lock_minutes`) Done 2026-12-10: [evidence](evidence/us2-accounts.md).
- [x] T038 [P] [US2] E2E `tests/e2e/us2-accounts.spec.ts`: create cashier, PIN sign-in, lock shortcut, switch user, keyboard-only Done 2026-12-10: [evidence](evidence/us2-accounts.md).

### Implementation
- [x] T039 [US2] `packages/domain/src/permissions.ts`: permission matrix as data, plus policy rules (PIN 4–6 digits, password ≥ 8 and ≠ username) Done 2026-12-10: [evidence](evidence/us2-accounts.md).
- [x] T040 [US2] `packages/service/src/auth/`: hashing, sessions (in-memory tokens), delay policy, the `auth.*` commands Done 2026-12-10: [evidence](evidence/us2-accounts.md).
- [x] T041 [US2] `packages/service/src/commands/users.ts`: `user.create|update|setActive|resetSecret`, `auth.changeOwnSecret` Done 2026-12-10: [evidence](evidence/us2-accounts.md).
- [x] T042a [US2] Tests in `packages/service/test/settings.test.ts`: `settings.update` for business, register and idle lock per role; before/after values in `detail_json` (FR-032); validation of `store_meta.trade_name`, `branch_code`; `session.touch` resets the idle timer Done 2026-12-10: [evidence](evidence/us2-accounts.md).
- [x] T042b [US2] `packages/service/src/commands/settings.ts`: `settings.update`, `session.touch` (`session.touch` lives with the other session commands in `packages/service/src/auth/commands.ts`) Done 2026-12-10: [evidence](evidence/us2-accounts.md).
- [x] T042c [US2] Renderer Settings screen (business, register, idle lock, training entry) in `apps/desktop/src/renderer/features/settings/` Done 2026-12-10: [evidence](evidence/us2-accounts.md).
- [x] T042 [US2] Renderer: sign-in user tiles, PIN pad + password field, lock screen hiding data, users admin screen in `apps/desktop/src/renderer/features/{auth,users}/` Done 2026-12-10: [evidence](evidence/us2-accounts.md).

**Checkpoint**: US1 + US2 is a releasable foundation MVP. ⏳ Dev build 2026-12-10 ([evidence](evidence/us2-accounts.md)): accounts, PIN/password sign-in, lock and switch user, progressive delay, restart notice, settings. Still open: code review of Phase 4; T027b and T034 (ENV-A).

---

## Phase 5: User Story 6 - Data safety: startup, upgrades, single instance (P1)

*(This P1 story is placed after US2 because it needs real data to migrate.)*

**Goal**: integrity at start, snapshot + single-transaction migration, downgrade refusal, recovery mode, single instance across Windows users, disk margins, uninstall keeps data.
**Independent Test**: spec US6 with synthetic data from T010.

### Tests first
- [x] T043 [P] [US6] Upgrade tests in `packages/store-sqlite/test/upgrade.test.ts`: N→N+1 on the fixture preserves counts and checksums (SC-005); an injected failure leaves the file byte-identical (AC-602); downgrade refusal (AC-603); checksum mismatch → recovery (data-model.md `schema_migration.checksum`) — ✅ [evidence](evidence/us6-data-safety.md)
- [x] T044 [P] [US6] Fault test in `tools/fault/migrate.fault.ts`: kill during migration ×20 (SC-003) — ✅ [evidence](evidence/us6-data-safety.md)
- [x] T045 [P] [US6] Startup tests in `packages/service/test/startup.test.ts`: unreadable file, integrity fail, unwritable folder → recovery mode; damaged file never overwritten (AC-604) — ✅ [evidence](evidence/us6-data-safety.md)
- [ ] T046 [P] [US6] Single-instance test in `tests/e2e/us6-instance.spec.ts`: second launch same user; second Windows user (manual on ENV-A; evidence) (AC-605) *Automated part PASSED on the dev PC 2026-12-10: same-user relaunch, and a second profile stopped by the machine-wide lock ([evidence](evidence/us6-data-safety.md)). The real second Windows user waits for ENV-A.*
- [ ] T047 [P] [US6] Disk-margin tests with a stubbed free-space provider (AC-606, research R-9 snapshot margin), plus one real nearly-full VHD run on ENV-A (RI-09) *Stubbed tests PASSED on the dev PC 2026-12-10 ([evidence](evidence/us6-data-safety.md)). The nearly-full VHD run waits for ENV-A.*

### Implementation
- [x] T048 [US6] `packages/service/src/startup.ts`: the sequence in architecture §6.2, recovery-mode gating of commands — ✅ [evidence](evidence/us6-data-safety.md)
- [x] T049 [US6] Pre-migration snapshot via `db.backup()` + verify, recorded in `backup_record` (kind `pre_migration`) and `schema_migration.snapshot_path`; keep at least the 3 most recent snapshots, never deleting the latest (FR-045) — ✅ [evidence](evidence/us6-data-safety.md)
- [x] T050 [US6] Renderer recovery-mode and "Upgrade could not be completed" screens — ✅ [evidence](evidence/us6-data-safety.md)
- [x] T050a [US6] Renderer disk banner on every screen, warning and critical (AC-606 "warns persistently"; no task covered the window side). Added 2026-12-10 during Phase 5 — ✅ [evidence](evidence/us6-data-safety.md)
- [x] T051 [US6] `machine-audit.log` writer (research R-14), used by recovery mode and service restart; test in `packages/service/test/machine-audit.test.ts`. (Store deletion was removed from S1: AC-608 moved to S5, OD-105.) — ✅ [evidence](evidence/us6-data-safety.md)
- [ ] T052 [US6] ENV-A runs: uninstall keeps data, reinstall opens sign-in (AC-607); manual installer upgrade (SPK-12, SPK-14). Evidence `evidence/us6-lifecycle.md`

---

## Phase 6: User Story 3 - Manager override (P2)

### Tests first
- [x] T053 [P] [US3] `packages/service/test/override.test.ts`: approve (AC-301), wrong/cashier credentials, cancel via `override.cancel` (AC-302), audit-query approval scope (one filter, 60 s, by `approval_id`), replay and expiry (AC-303), self-approval refused (data-model.md `override_approval.operation`, `override_approval.target`, `override_approval.request_hash`, `override_approval.approver_user_id`, `override_approval.expires_utc`, `override_approval.consumed_op_id`, `override_approval.reason`) — ✅ [evidence](evidence/us3-override.md) (audit approval: [us4-audit](evidence/us4-audit.md))
- [x] T054 [P] [US3] E2E `tests/e2e/us3-override.spec.ts` — ✅ [evidence](evidence/us3-override.md)

### Implementation
- [x] T055 [US3] `packages/service/src/commands/override.ts` plus approval consumption in `settings.update` and `audit.query` — ✅ [evidence](evidence/us3-override.md) (audit approval: [us4-audit](evidence/us4-audit.md))
- [x] T056 [US3] Renderer: an inline "Ask a manager" dialog component, reusable for later slices — ✅ [evidence](evidence/us3-override.md)

---

## Phase 7: User Story 4 - Audit history (P2)

- [x] T057 [P] [US4] Tests in `packages/service/test/audit-query.test.ts`: filter and paging (AC-401), no purge path exists (FR-033), no edit/delete command exists (AC-402), chain failure event at startup (AC-403), export redaction (AC-404) — ✅ [evidence](evidence/us4-audit.md)
- [x] T057a [P] [US4] Event-catalogue test: the codes in contracts/commands.md equal FR-030's list plus the documented extras, and each command emits its code (data-model.md `audit_entry.event`, `audit_entry.detail_json`) — ✅ [evidence](evidence/us4-audit.md)
- [x] T058 [US4] `packages/service/src/commands/audit.ts`: `audit.query|export|verifyChain`, plus incremental verification at startup — ✅ [evidence](evidence/us4-audit.md)
- [x] T059 [US4] Renderer audit screen with filters, tabular time and keyboard navigation — ✅ [evidence](evidence/us4-audit.md)

---

## Phase 8: User Story 7 - Back up now (P2)

- [x] T060 [P] [US7] Tests in `packages/store-sqlite/test/backup.test.ts`: backup under concurrent writes is verified (AC-701); destination removed, full or read-only leaves no final-named partial file (AC-702; research R-10); cashier refused (AC-703) (data-model.md `backup_record.verified`) — ✅ [evidence](evidence/us7-backup.md)
- [x] T061 [P] [US7] Fault test in `tools/fault/backup.fault.ts`: kill during backup ×20 (SC-003) — ✅ [evidence](evidence/us7-backup.md)
- [x] T062 [US7] `packages/store-sqlite/src/backup.ts` (shared with T049) and the `backup.now` command — ✅ [evidence](evidence/us7-backup.md)
- [x] T063 [US7] Renderer backup screen with a folder picker (main-process dialog), progress, result path and size — ✅ [evidence](evidence/us7-backup.md)

---

## Phase 9: User Story 5 - Owner recovery (P2)

- [x] T064 [P] [US5] Tests in `packages/service/test/recovery.test.ts`: AC-501 (new code issued, old one invalid; data-model.md `recovery_code.consumed_utc`, `recovery_code.code_hash`), AC-502 (delay; `recovery_code.failed_count`, `recovery_code.locked_until_utc`), AC-504 re-issue; no code or token in `operation_result` (contracts § redaction) — ✅ [evidence](evidence/us5-recovery.md)
- [x] T065 [US5] `auth.recoverOwner`, `auth.reissueRecoveryCode` commands — ✅ [evidence](evidence/us5-recovery.md)
- [x] T066 [US5] Renderer "Forgot owner password" flow, including the AC-503 guidance text — ✅ [evidence](evidence/us5-recovery.md)

---

## Phase 10: User Story 8 - Diagnostics and support bundle (P3)

- [x] T067 [P] [US8] Tests in `packages/service/test/diag.test.ts`, plus `tools/scan-bundle.ts`, an automated secret scanner (AC-801, AC-802) — ✅ [evidence](evidence/us8-diagnostics.md)
- [x] T068 [US8] `diag.summary` (including the build identifier, FR-052), `diag.exportBundle` (works in recovery mode) — ✅ [evidence](evidence/us8-diagnostics.md)
- [x] T069 [US8] Renderer "About & diagnostics" screen — ✅ [evidence](evidence/us8-diagnostics.md)

---

## Phase 11: Polish & Cross-Cutting Concerns

- [x] T069a [P] Plain-language message catalogue `apps/desktop/src/renderer/messages/en.ts` for every rejection code, reviewed against FR-061 (what happened + what to do), with a test that every code has a message — ✅ [evidence](evidence/polish.md) (2026-12-11: every code has a message; test written first)
- [ ] T070 [P] Accessibility pass on all S1 screens: axe in e2e, NVDA smoke, Impeccable `audit` against DESIGN.md (FR-060). Evidence in `evidence/a11y.md` *Partly done 2026-12-11 ([evidence](evidence/a11y.md), [review](evidence/polish.md)): NVDA script written; static audit, 9 of 10 findings confirmed and fixed, token contrast test, e2e `s1-a11y.spec.ts`. Open: axe (needs the owner's OK for a dev dependency), NVDA, display scaling*
- [ ] T071 [P] Performance on ENV-B with the T010 dataset: SC-002 timings and the S1 command round-trip p95 < 50 ms (plan). Evidence in `evidence/perf.md` *Dev-PC part done 2026-12-11 ([evidence](evidence/polish.md)): with 250k entries, cold start p50 2.9 s, max 4.9 s after the faster chain check (contract unchanged). Open: ENV-B*
- [ ] T072 Link the SPK-03 evidence (T076) and the SC-003 aggregate report (T027, T027a, T027b, T044, T061) *Partial 2026-12-11: [sc-003.md](evidence/sc-003.md) combines the process-kill results. Open: T027b power-off and SPK-03 (T076)*
- [x] T073 Independent review: ECC `ecc-security-review` on auth, overrides, IPC and preload; optional `ponytail-review` on the diff; record the findings and their resolution — ✅ [evidence](evidence/polish.md) (2026-12-11: 4 of 9 security findings confirmed, all fixed or recorded; `ponytail-review` not run)
- [ ] T074 Usability test on ENV-B with 3 non-technical testers: keyboard-only (SC-006) and unaided install-to-first-sign-in under 10 min (SC-001)
- [ ] T075 Run quickstart.md end to end on ENV-A; update docs/handoff.md and the release evidence table rows that S1 covers (REL-01, REL-02, REL-10, REL-11 uninstall/reinstall part, REL-14, REL-16 for S1 screens)

---

## Dependencies & Execution Order

### Phase Dependencies
Phase 0 → Phase 1 → Phase 2 → US1 → US2 → US6 → {US3, US4, US7, US5} in parallel → US8 → Polish.
US3 and US4 depend on US2 (sessions). US7 shares backup code with US6 (T049/T062, one owner). US5 depends on US1 (recovery code issued at setup). US8 depends on US6 (recovery mode).

### Within each story
Tests (fail first) → domain/service → renderer → evidence.

### Parallel Opportunities
- Phase 1: T007–T010 in parallel.
- Phase 2: test tasks T011–T014 in parallel; T016–T019 (store-sqlite) by one owner, while T015 (contracts) and T022–T023 (desktop) proceed in parallel.
- After US6: US3, US4, US5 and US7 in parallel (different files). **packages/contracts and migrations stay single-owner.**

## Parallel Example: User Story 2
```text
T035 permissions.matrix.test.ts  ║  T036 auth.test.ts  ║  T037 idle.test.ts  ║  T038 us2-accounts.spec.ts
```

## Implementation Strategy

### MVP First
Phase 0–2, then US1 + US2: an installable app with real accounts. Demo it on ENV-A.

### Incremental Delivery
Add US6 (safe upgrades) before any build goes to a pilot PC. Then US3/US4/US7/US5, then US8. S1 is accepted only when every AC and SC has linked evidence.

## Notes
- Tasks cite acceptance IDs and data-model fields where they implement constraints. FR-level traceability is through the story phase (each phase implements its story's FRs).
- Do not tick a task without a linked evidence file or test name.
- Migrations, contracts and the lockfile have a single owner (the coordinator).
