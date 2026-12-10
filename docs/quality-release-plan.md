# Quality and release plan

Status: **Draft** · 2026-12-10 · Every check below is **PLANNED** (not executed) unless the Evidence column links a result.

## 1. Reference environments

| ID | Environment | Purpose |
|---|---|---|
| ENV-A | Clean Windows 11 x64 VM (Hyper-V or VirtualBox), no dev tools, networking disabled, standard user plus one admin for install | Installer, first run, offline proof |
| ENV-B | Reference till PC: lowest pilot-class hardware, e.g. 4 GB RAM, dual-core, HDD or eMMC, 1366×768 | Performance, real devices |
| ENV-C | Developer machine | Unit, integration and fault tests |
| HW-1 | 80 mm ESC/POS USB printer with a drawer kick (model chosen under UD-08) | Printing, drawer |
| HW-2 | 58 mm ESC/POS printer | Narrow layout |
| HW-3 | USB HID barcode scanner, Enter suffix | Scanning |
| ENV-A10 | Clean Windows 10 22H2 x64 VM, same rules as ENV-A | Installer and first run on Windows 10 |

**Windows 10 22H2 is in the baseline** (owner decision 2026-12-10). It reached end of support in Oct 2025, so the release notes and merchant onboarding must state the security risk. The dev PC is Windows 10, so spikes run here first and are repeated on clean VMs.

## 2. Reliability invariants → evidence

| ID | Invariant | First slice | Verification |
|---|---|---|---|
| RI-01 | Money exact in centavos; defined rounding and allocation | S2 (domain from S1) | Property tests; golden receipts |
| RI-02 | Fractional quantity and unit conversions; historical snapshots | S2 | Unit and property tests; catalog-change-after-sale test |
| RI-03 | Sale + lines + tenders + stock + cash + doc number + print intent + audit + op result in one transaction | S2 | Fault injection: kill the service at each statement boundary (tools/fault) |
| RI-04 | External payment effects outside the transaction, with a state machine | Roadmap (design S2) | State-machine tests when introduced |
| RI-05 | Durable `opId` reuse: no duplicate sale on double click, timeout or crash | S1 (mechanism), S2 (sale) | Replay tests; double-submit e2e; crash-after-commit test |
| RI-06 | Immutable financial history; linked corrections | S1 (audit), S2/S3 | Trigger tests that UPDATE/DELETE are refused |
| RI-07 | Traceable inventory and cash movements; negative-stock and over-refund policy | S2/S3 | Concurrent refund test against the remaining refundable amount |
| RI-08 | Print follows commit; no undo or duplicate on print failure; print intent persisted | S2 | Unplugged-printer e2e; reprint marked |
| RI-09 | Crash/power-loss recovery, disk full, unknown outcome, DB locking, safe restart | S1 | SC-003 power-off cycles; disk-full VM; `op.status` tests |
| RI-10 | Consistent backups, retention, integrity, restore drills, independent copy | S1 (backup now), S4 | Backup-under-load test; restore drill on ENV-A |
| RI-11 | Merchant identity and sequence continuity on restore/migration | S4/S6 | Restore-to-new-PC test compares store id, document series and chain head |
| RI-12 | Schema compatibility; pre-upgrade snapshot; no promise that an old backup keeps later sales | S1 | Upgrade N→N+1, failure injection, downgrade refusal |

## 3. Test strategy

| Layer | Tool (proposed) | What it must prove | Not acceptable |
|---|---|---|---|
| Domain | Vitest + fast-check | Arithmetic, allocation, rounding, state transitions | Tests that restate the implementation |
| Service | Vitest with a **real SQLite file** in a temp dir | Authorization of every matrix cell, idempotency, audit entries, transaction rollback | Mocked database for transactional behavior |
| Persistence | Vitest | Migrations on representative synthetic data, triggers, backup/snapshot, integrity | Only an empty-DB migration test |
| Fault | Node harness that kills the service at injected points; VM power-off scripts | RI-03, RI-05, RI-09 | "Should be atomic" by inspection |
| E2E | Playwright `_electron` against the **packaged** app | Key flows, keyboard-only, focus, permission-denied UI | Browser-only preview as proof of the desktop app |
| Accessibility | axe in e2e + manual screen-reader smoke (NVDA) + Impeccable audit | WCAG 2.2 AA contrast, names, focus | Anti-slop scan as accessibility proof |
| Hardware | Manual qualification scripts per device | Print layouts, ₱ glyph, drawer kick, scanner suffix, paper-out | Emulated printer only |
| Performance | Synthetic dataset generator (1 year: 50k sales, 5k SKUs, 250k audit) on ENV-B | Scan-to-line < 100 ms p95; sale commit < 150 ms p95; start < 5 s; day report < 2 s | Measurements on the dev machine only |

ECC `tdd-workflow` and `verification-loop` guide the cycle. Coverage targets are a floor (80% of lines in `domain` and `service`), **not** the goal. The money, permission, transaction, idempotency, migration and recovery suites are mandatory regardless of coverage.

## 4. Release evidence checklist (pilot release)

| # | Check | Env | Status |
|---|---|---|---|
| REL-01 | Clean offline install on ENV-A; no network access attempted (firewall log) | ENV-A | PLANNED |
| REL-02 | Startup and first-run setup; SC-001 timing | ENV-A/B | PLANNED |
| REL-03 | A correctly recorded cash sale matching the golden receipt and DB rows | ENV-B | PLANNED |
| REL-04 | Duplicate submission (double Enter, retry after timeout) yields one sale | ENV-B | PLANNED |
| REL-05 | Kill or power-off during sale commit; restart shows a consistent state; no duplicate | ENV-A/B | PLANNED |
| REL-06 | Printer unplugged / paper out during sale → sale kept, reprint marked | ENV-B + HW-1 | PLANNED |
| REL-07 | Partial and full return; refund ≤ remaining; restock decision; audit | ENV-B | PLANNED |
| REL-08 | Shift close with variance; totals trace to transactions | ENV-B | PLANNED |
| REL-09 | Backup to USB; full restore on a second clean PC; identity and series continuity | ENV-A ×2 | PLANNED |
| REL-10 | Upgrade N→N+1 with data; interruption mid-upgrade; recovery | ENV-A | PLANNED |
| REL-11 | Uninstall keeps data; reinstall opens the store; explicit data deletion works | ENV-A | PLANNED |
| REL-12 | Performance targets with the 1-year dataset | ENV-B | PLANNED |
| REL-13 | Signed installer and app; signature verified; SmartScreen behavior recorded | ENV-A | PLANNED |
| REL-14 | Support bundle contains no secrets (automated scan) | ENV-B | PLANNED |
| REL-15 | Fiscal validation sign-off by a qualified reviewer for the pilot merchant profile | — | PLANNED |
| REL-16 | Keyboard-only and accessibility audit of checkout, setup and shift screens | ENV-B | PLANNED |

## 5. Fiscal validation workstream (FIS)

The research input is [research/ph-fiscal-research.md](research/ph-fiscal-research.md). It is research, **not** a compliance claim.

1. Fix the pilot merchant profile (UD-01): VAT status, registration and existing machines.
2. Turn the confirmed rules into FIS-xx requirements in the S2/S3/S4 specs (invoice fields, numbering, X/Z readings, discounts, returns, retention).
3. Get a review by a qualified PH tax practitioner. Confirm the supplier and merchant obligations and the activation path with the BIR RDO.
4. Record the evidence (review memo, RDO response) in `docs/fiscal/`.
5. Release gate REL-15. The product and installer must never claim "BIR-compliant" or "BIR-accredited" without documented approval.

## 6. Installer lifecycle

| Topic | Plan |
|---|---|
| Package | electron-builder NSIS, per-machine, x64, fully offline (no web installer). The native SQLite module (better-sqlite3 13 ships an N-API prebuild) is unpacked from ASAR and **not rebuilt** (`npmRebuild: false`, no `@electron/rebuild`). SPK-01 verifies that `prebuilds/win32-x64.node` loads in the packaged app |
| Writable locations | `%PROGRAMDATA%\TindahanPOS` (ADR-0003); logs under it; nothing writable in Program Files |
| First run | Setup or training store (spec 001 US1) |
| Shortcuts | Start menu and desktop. ("Start with Windows" is a candidate for S5; not in S1) |
| Signing | Authenticode signing of the installer, uninstaller, app exe, DLLs **and `.node` files** (Smart App Control; ADR-0001; UD-09). SHA-256 checksums published with each release |
| Updates | **Manual signed installer** over the existing version. The app detects an installer-driven upgrade, then: safe shutdown → pre-migration snapshot → migrate (spec 001 US6). Automatic updates are a later feature |
| Interruption | The installer replaces program files only. Data migration runs in the app on first start, so an interrupted install leaves the data at the old schema with the snapshot |
| Uninstall | Removes program files and shortcuts and keeps data. Deletion is in-app and owner-only |
| Release pipeline | Tagged build on a clean CI runner → unit/service tests → package → sign → checksum → ENV-A smoke → manual hardware checks → release notes. Any automatic hook runtimes from dev tools are excluded from CI |
| Support docs | Merchant quick start, backup/restore guide, replacement-PC guide, troubleshooting, support-bundle instructions |
| Licensing (future) | Any licence check must allow offline trading indefinitely, or with a long grace period, and never block selling mid-shift |
