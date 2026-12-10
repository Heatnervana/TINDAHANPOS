# Implementation Plan: Installed Shell and Store Foundation

**Branch**: `001-store-foundation` | **Date**: 2026-12-10 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/001-store-foundation/spec.md`

**Status**: Draft for owner review. **Implementation is not authorized** until the owner approves this plan and the blocking spikes have evidence.

## Summary

Deliver an offline-installable Electron desktop app whose core service (plain Node in a `utilityProcess`) owns a per-store SQLite database. S1 provides atomic first-run setup, three roles with permissions enforced in the service, PIN/password sign-in with lock and progressive delay, owner recovery codes, one-shot manager overrides, a hash-chained append-only audit history, forward-only migrations with verified pre-migration snapshots, recovery mode, single-instance protection across Windows users, a verified "Back up now", diagnostics and a redacted support bundle. It also establishes the command envelope with `opId` idempotency and `op.status`, which S2's sale commit depends on.

## Technical Context

**Language/Version**: TypeScript 7.x (TS 6 alongside for lint tooling); Node 24.x as embedded in Electron 45.x

**Primary Dependencies**: Electron 45, electron-vite 6, React 19, Tailwind 4 + owned shadcn/ui components, zod 4, better-sqlite3 13 (prebuild, no rebuild), electron-builder 26 (NSIS), @electron/fuses (ADR-0001)

**Storage**: SQLite file per store in `%PROGRAMDATA%\TindahanPOS\stores\<storeId>\store.db`; WAL + synchronous=FULL (research R-2)

**Testing**: Vitest (domain, service and persistence against real SQLite files), fast-check, a Node fault-injection harness, Playwright `_electron` against the packaged app, axe

**Target Platform**: Windows 10 22H2 x64 and Windows 11 x64 (both qualified; owner decision 2026-12-10)

**Project Type**: desktop-app (npm-workspaces monorepo)

**Performance Goals**: cold start to sign-in < 5 s and unlock < 1 s on ENV-B with 250k audit entries (SC-002); command round-trip p95 < 50 ms for S1 writes

**Constraints**: fully offline; no remote resources; per-machine install; standard-user runtime; 1366×768 at 100–150% scaling; keyboard-only operable

**Scale/Scope**: 1 store, 1 register, ≤ 20 users, ~25 commands, ~12 screens (welcome, setup ×4, sign-in, lock, home shell, users, settings, audit, backup, diagnostics, recovery mode)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Applies | How the plan satisfies it | Pre | Post-design |
|---|---|---|---|---|
| I Transaction Accuracy | Partly (no money in S1) | Domain money module and rounding are deferred to S2. S1 builds the atomic-transaction and snapshot machinery money will use | ✅ | ✅ |
| II Accountable Access and Audit | **Yes** | Matrix enforced in the service (FR-020); overrides record requester, approver and reason (FR-026); append-only audit with triggers and hash chain (FR-031); no edit/delete commands | ✅ | ✅ |
| III Payment and Customer Data | Partly | No card or customer data. Secrets hashed (R-5); bundle and logs redacted (R-13, FR-051) | ✅ | ✅ |
| IV Recovery and Reconciliation | **Yes** | `opId` + `operation_result` in the same transaction; `op.status`; atomic setup (R-4); snapshot before migration (R-3); recovery mode; verified backup (R-10) | ✅ | ✅ |
| V Cashier Usability | **Yes** | Keyboard-only, visible focus, accessible names, plain-language errors (FR-060/061); the lock screen hides data | ✅ | ✅ |
| Operating constraints: backups and restore | Partly | Backup-now and verification in S1. **Restore and its test are in S4** and gate production use, as the constitution requires | ✅ (recorded) | ✅ |
| Development workflow | **Yes** | Acceptance IDs per story; failure cases (denied access, duplicate submission, interruption) are explicit tasks; synthetic data only; migration verified on representative data (SC-005) | ✅ | ✅ |

No violations, so Complexity Tracking is empty.

## Project Structure

### Documentation (this feature)

```text
specs/001-store-foundation/
├── plan.md              # This file
├── research.md          # Phase 0: S1 decisions R-1…R-13
├── data-model.md        # Phase 1: tables, triggers, state machines
├── quickstart.md        # Phase 1: validation and run guide
├── contracts/
│   └── commands.md      # Phase 1: command and event contract, audit codes
├── checklists/
│   ├── requirements.md  # Spec quality (from /speckit-specify)
│   └── reliability.md   # Requirements-quality checklist (from /speckit-checklist)
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
apps/desktop/
├── src/main/            # lifecycle, single-instance (R-8), window/navigation policy, IPC router, fuses config
├── src/preload/         # frozen pos.invoke/pos.on bridge with command allow-list
├── src/renderer/        # React screens: welcome, setup, sign-in, lock, users, settings, audit, backup, diagnostics, recovery
├── electron-builder.yml # nsis per-machine, asarUnpack *.node, npmRebuild:false, PROGRAMDATA ACL include script
└── build/installer.nsh  # data-folder creation + ACL; uninstall keeps data
packages/contracts/src/  # envelope, command schemas (zod), error codes, events
packages/domain/src/     # permission matrix, policy rules (password/PIN, delays, margins), audit canonicalization
packages/service/src/    # host entry (utilityProcess / plain Node), command bus, sessions, overrides, idempotency, jobs
packages/store-sqlite/
├── src/                 # connection, pragmas, repositories, snapshot/backup, integrity, chain verify
└── migrations/0001_foundation.sql
tests/e2e/               # Playwright _electron specs per user story
tools/fault/             # kill/power-cut harness (SC-003)
tools/fixtures/          # synthetic dataset generator (250k audit entries)
```

**Structure Decision**: an npm-workspaces monorepo with Electron confined to `apps/desktop`. `packages/*` must not import `electron`, and a lint rule enforces this. That keeps SPK-16 and ADR-0005 true from the first commit.

## Phase notes
- **Phase 0 (research)** ([research.md](research.md)): done. The analysis findings of 2026-12-10 were applied, and the open requirement-quality items are in checklists/reliability.md.
- **Phase 1** ([data-model.md](data-model.md), [contracts/commands.md](contracts/commands.md), [quickstart.md](quickstart.md)): done.
- **Spike gates**: see the table below. It is the single canonical list; other documents link here.

### Spike gates

| Gate | Spikes | Task | Unblocks |
|---|---|---|---|
| G-A: before any S1 production code | SPK-01 packaged better-sqlite3 · SPK-05 utilityProcess responsiveness · SPK-15 fuses + native module | T001–T003 | ADR-0001 **accepted for the core stack** (T004) |
| G-B: before S1 acceptance | SPK-03 commit durability (crash + power-off) · SPK-12 installer lifecycle · SPK-14 manual upgrade with migration | T076, T052 | S1 acceptance |
| G-C: before S2 printing work (not S1) | SPK-06…SPK-10 printing, drawer, ₱ glyph, HTML fallback, status · SPK-11 scanner | S2 tasks | ADR-0001 **printing section** accepted |
| G-D: before the pilot installer | SPK-13 signing/SmartScreen/SAC · SPK-02 Electron major upgrade · SPK-16 Electron-free domain | S5 tasks | Release |
- **Design**: S1 screens use the DESIGN.md tokens once that file is accepted. Until then, functional work uses neutral components, with no styling churn.

## Complexity Tracking

None.
