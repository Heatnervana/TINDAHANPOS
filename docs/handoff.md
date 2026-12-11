# Handoff: current state

**Updated**: 2026-12-11 · **Phase**: S1 phases 1–10 done in the dev build; Phase 11: T069a and T073 done, T070–T072 partly done, T074–T075 need VMs or testers. **S2 "First sale" is a working prototype in the dev build** (`specs/002-first-sale/`), **accepted by the owner as the S2 baseline on 2026-12-11** (after it was built). The fiscal parts stay configurable and unvalidated (UD-02 deferred: "build first"); nothing claims BIR compliance.

## S1 Phase 11 polish (2026-12-11, after S2 was accepted)
- **Done**:
  - T069a: a message catalogue for every rejection code.
  - T073: independent security review; 4 findings confirmed and fixed (the default menu, the renderer crash, the clock set back, the lockout audit flood).
  - Most of T070: 9 accessibility findings fixed, a token contrast test, a new `field` border token in DESIGN.md, and an e2e test.
  - Evidence: [polish.md](../specs/001-store-foundation/evidence/polish.md).
- **Partly done**:
  - T071, the dev-PC timings. With 250,000 audit entries, cold start was 4–17 s. A faster chain check (same bytes, still the whole chain at every start, contract unchanged) brought it to p50 2.9 s, max 4.9 s, so the dev-PC test passes. **SC-002 on ENV-B is still open.** If it is missed there, the remaining options change the contract and need the owner: check in the background after opening, check incrementally from a checkpoint, or relax SC-002.
  - Review fixes from that change: a chain check that throws at startup now warns the owner (it used to count as a pass); audit text with a lone surrogate no longer breaks the chain.
  - Pre-existing S2 race fixed: F8/F9 pressed just after a scan could be ignored (TillScreen listener, now `useLayoutEffect`).
  - T072: [sc-003.md](../specs/001-store-foundation/evidence/sc-003.md).
- **Needs the owner**:
  - an OK to add the dev dependency `@axe-core/playwright` (T070);
  - NVDA for the screen-reader smoke test: the script is in [a11y.md](../specs/001-store-foundation/evidence/a11y.md).
- **Needs VMs or people**: T071 on ENV-B, T072 power-off runs and SPK-03, T074 (3 testers), T075 (ENV-A quickstart).
- **Not fixed**: the forward clock-skip half of auth-1 (a monotonic deadline). It is outside the threat model in ADR-0003; left for the owner.
- **Perf harness**: `packages/service/perf/s1-fixture.perf.ts`, then `tests/e2e/perf/s1.perf.spec.ts`. Steps are in polish.md.

## S2 First sale: state (2026-12-11)
- **What works** (real app, preview printer):
  - Products: piece, pack with a piece price, weighed. Owner and manager.
  - Shift: open with a float; close with a blind count, expected and variance.
  - Till: scan or search, weight, pack ↔ piece, cart, cash plus recorded GCash/Maya with change, and the senior/PWD discount.
  - One-transaction, idempotent `sale.complete`.
  - Printing after the commit through a durable print queue; receipt preview, retry and REPRINT.
  - Today's receipts; day summary; settings for tax and discount (owner) and printer (owner, manager).
- **Run it**:
  ```powershell
  npm run dev -w @tindahanpos/desktop
  ```
  Then follow [quickstart.md](../specs/002-first-sale/quickstart.md). Receipts are written to `<data>\receipts\<store>\<date>\`.
- **Evidence**: [specs/002-first-sale/evidence/](../specs/002-first-sale/evidence/README.md): one file per story, polish.md and review.md. The README records honestly which tests were written test-first and which after the code.
- **Review**: the spec review confirmed 14 of 16 spec defects, all written into the spec. The code review confirmed 11 of 15 findings (9 distinct), all fixed with tests; 2 were high. Details in [review.md](../specs/002-first-sale/evidence/review.md).
- **Checks** (2026-12-11, after the review fixes):
  - `npm run verify`: 581 passed, 3 todo.
  - `npm run e2e`: 25 passed, plus the senior/PWD e2e (T038) run on its own.
  - `npm run fault`: 38 passed (867 s).
  - Dev-PC timings with 5,000 products: lookup p95 4 ms, `sale.complete` p95 21 ms.
- **Tasks**: all 49 ticked with evidence (T049 is the owner's midnight change; several tests were written after the code, see the evidence README).

**Owner decisions 2026-12-11** (recorded in the spec's Open Decisions and Change log):
- S2 spec, plan and tasks accepted as the baseline.
- UD-01: keep the non-VAT default.
- OD-201: senior/PWD math kept as built until a qualified review; no 5% basic-necessities discount yet.
- OD-202: ID printed in full on the receipt.
- OD-203: a cashier may close their own shift.
- OD-204: unsent carts are not kept across a crash.
- "Continues past midnight" also marks a shift still open after midnight (FR-050 changed; T049 done).

**Open items from S2:**
1. No receipt printer has been tested (G-C, UD-08). The Windows raw path is tested up to the bytes and exit codes. Failures before any byte is sent are recorded as `unknown` (a rejected review finding); revisit with devices.
2. A qualified PH tax review is still needed before any real trading (REL-15): senior/PWD rules, VAT figures, invoice format (UD-02).
3. Timing at the minimum PC (ENV-B, SC-002/SC-003) and 100 power cuts (SC-004, ENV-A VM) are still to do.
4. Not covered by an automated test: the reprint-intent fix and the scan-queue hold (both renderer-only). The renderer has no React test library; adding one needs the owner's OK.
5. The service suite is slower; its timeout is now 20 s (`vitest.config.ts`).

## S1: last session before S2
Phases 6–10 were built on 2026-12-11 without stopping between them, as the owner asked:
- **Phase 6 / US3** manager override ([evidence](../specs/001-store-foundation/evidence/us3-override.md)): `override.request` / `override.cancel`, one-use approvals for one exact payload, 60 s; the "Ask a manager" prompt, used for the idle lock and the audit history.
- **Phase 7 / US4** audit history ([evidence](../specs/001-store-foundation/evidence/us4-audit.md)): `audit.query`, `audit.people`, `audit.export` (CSV), `audit.verifyChain`, the chain check at start with an owner warning, the Audit history screen.
- **Phases 6–7 code review**: 15 findings, 12 confirmed and fixed (listed in us4-audit.md). It added **migration 0003 `audit_head`** (detects entries cut from the end of the history) and the read command **`audit.people`**. Both are contract changes for the owner to confirm.
- **Phase 8 / US7** back up now ([evidence](../specs/001-store-foundation/evidence/us7-backup.md)): `backup.now` (verified `VACUUM INTO` copy, then record and audit), Settings → Backup, the backup crash test (120 kills).
- **Phase 9 / US5** owner recovery ([evidence](../specs/001-store-foundation/evidence/us5-recovery.md)): `auth.recoverOwner`, `auth.reissueRecoveryCode`, "Forgot owner password?" on the sign-in screen, Settings → Recovery code.
- **Phase 10 / US8** diagnostics ([evidence](../specs/001-store-foundation/evidence/us8-diagnostics.md)): `diag.summary`, `diag.exportBundle` (also in recovery mode, without sign-in), `tools/scan-bundle.ts`, Settings → About & diagnostics and the same panel on the store-problem screen.
- Last full run: verify 414 passed / 3 todo, e2e 23 passed; fault 29 passed (697 s, before Phase 10, which adds no crash path).

**Open items from Phases 6–10:**
1. Contract changes to confirm: `audit.people` (new read), migration 0003 `audit_head`, the bus's `prepare` step for writes (used by `backup.now`).
2. ENV-A: a write-protected USB drive and power-off during a backup.
3. The Ask a manager prompt, Audit history and Backup screens were checked by e2e tests only; no Impeccable review yet.
4. An idle lock that ends the session while the Ask a manager prompt is open: the automatic cancel is refused and not recorded.
5. Owner recovery resets the first owner set up who is still active (the spec does not say which owner). Confirm, or add a `userId` to `auth.recoverOwner`.
6. Tests that hash passwords can pass the 5 s limit when the PC is busy (one `verify` run had 5 such timeouts; the next passed). Consider a longer timeout for those files.
7. AC-604 also asks for "a copy of the damaged file for support" in recovery mode; the bundle describes the file (size) but does not copy it. Not in T067–T069; confirm whether it is wanted.

Earlier: Phase 5 (US6) is done in the dev build ([evidence](../specs/001-store-foundation/evidence/us6-data-safety.md)): the startup sequence (writability probe, read-only `quick_check`, ledger and audit-chain checks, then for an upgrade the 2.2× space check, full integrity check, verified `db.backup()` snapshot and one-transaction migration that also records the snapshot, `backup_record` and `schema.upgraded`), modes `recovery` / `refused` / `upgradeFailed` with `app.status.problem`, `machine-audit.log`, keep-3 snapshot retention, the three problem screens and a disk banner. The migration crash test (120 kills) passes.

**Open items from Phase 5:**
1. **Contract change for the owner to confirm:** `app.status` gained mode `refused` (a store from a newer app; reported as `recovery` before) and the `problem` field (contracts/commands.md).
2. **New task T050a** (disk banner) was added: AC-606 asks for a persistent warning and no task covered the window side.
3. **Finding, needs a task:** quitting the app kills the service without closing the database (`ServiceSupervisor.stop()` posts `shutdown` and kills at once). No data is lost, but every start does crash recovery of a leftover WAL. Fix: wait for the service to close the store, kill after a timeout.
4. ENV-A: T046 with a real second Windows user, T047's nearly-full VHD, T052 (uninstall/reinstall, installer upgrade).
5. An audit-chain failure at start is only logged; the owner warning and audit event are AC-403 (T057, US4). Diagnostics in recovery mode arrive with US8.
6. The problem screens and banner were checked from tests and one screenshot only; no Impeccable review yet.

Previously, Phase 4 (US2) was done in the dev build ([evidence](../specs/001-store-foundation/evidence/us2-accounts.md)): permission matrix in the domain and enforced in the service, PIN/password sign-in with in-memory session tokens bound to the window, lock (Ctrl+L and idle, service-side) and switch user, the progressive delay kept across restarts, user lifecycle with the last-owner guard, settings, and the restart notice. The owner is signed in straight after setup. Code-reviewed (8 findings, all fixed; migration 0002 adds `operation_result.actor_user_id`): 228 unit tests (+25 todo matrix cells for later stories), 13 e2e and `npm run fault` (setup + user.create, 15 tests) pass.

(Phase 5 has since been built; see above.)

**Open items from Phase 4:**
1. Two read commands were added to the contract by the coordinator: `settings.get` and `user.list` (contracts/commands.md). The owner should confirm them.
2. 25 permission-matrix cells are `it.todo` until US3 (override), US4 (audit), US7 (backup) and US8 (diagnostics) add their commands.
3. Re-issuing the recovery code (US5) is not built; the "code already issued" note on Home says so.
4. The US2 screens were checked from screenshots only; no Impeccable review yet.

Phase 3 (US1) is done in the dev build ([evidence](../specs/001-store-foundation/evidence/us1-setup.md)): first-run setup with the R-4 pending folder → atomic rename → machine.json, the recovery code shown once, the training store with its banner and demo accounts, app.status modes, and restart to the sign-in list. After the code review (9 findings, all fixed): 158 unit tests, 8 e2e and the setup fault harness (160 kills) pass.

**Open items from Phase 3:**
1. ~~AC-102 owner signed in after setup~~: done in Phase 4.
2. ~~T027a~~: done in Phase 4. T027b and T034 need the ENV-A VMs.
3. The US1 checkpoint stays ⏳ until T027b and T034 are done.
4. A CSS comment bug silently dropped all design tokens; the build only warned. Consider failing the build on CSS warnings.
5. The setup screens have not had an Impeccable review yet (checked by eye at 1366×768).

**Open items found in Phase 2 (no task yet):**
1. ADR-0001 amendment 4: a sha256 manifest of unpacked `.node` files, checked before `require`. It needs a task (change control), for example under the packaging work.
2. The SQLite cross-process lock anomaly with Node IPC children on the dev PC (evidence/phase2.md § Finding). The production utilityProcess is not affected. Repeat the probe on the clean VMs, and keep the T027 fault tests free of that assumption.

## Read first (in this order)
1. [CLAUDE.md](../CLAUDE.md)
2. [specs/001-store-foundation/spec.md](../specs/001-store-foundation/spec.md) → [plan.md](../specs/001-store-foundation/plan.md) → [tasks.md](../specs/001-store-foundation/tasks.md)
3. [product-plan.md](product-plan.md) §2 (requirement register) and §6 (slices)
4. [architecture.md](architecture.md), [adr/](adr/)
5. [tooling.md](tooling.md) §9 (what still needs verifying)

## Decisions made in this session
- Spec Kit 1.4.9 is kept (1.5.0 not adopted); the Claude integration is the default; Codex is kept.
- ECC v2.2.3 and Ponytail v5.3.3 are installed as **copied skill files**, because their installers overreach (tooling §4–5). `security-review` → `ecc-security-review`.
- Hallmark @04977e15 and Impeccable 4.13.2 (engine 0.1.36) are installed project-scoped with **no hooks**. One DESIGN.md (proposed): theme Ink, Windows system face, ink shell bar.
- The stack is proposed as Electron 45 / React 19 / TS 7 / Tailwind 4 / better-sqlite3 13 (prebuild, **no rebuild**) / electron-builder 26 NSIS per-machine. Data goes in `%PROGRAMDATA%\TindahanPOS` (ADR-0001, 0003).
- The first full spec is **S1 Store Foundation** (install, setup, accounts, override, audit, upgrades, backup-now, diagnostics). S2 (first cash sale) waits for fiscal decisions.
- Fiscal findings changed S1: the training store is gated by `store_meta.fiscal_status` (FIS-13). **In-app deletion of a real store was removed from S1** (constitution II and FIS-22; moved to S5 as OD-105).
- Spike gates G-A…G-D are defined once, in `specs/001-store-foundation/plan.md § Spike gates`.

## Owner decision 2026-12-10
The fiscal workstream (BIR accreditation, pilot tax profile, practitioner review) is **paused; build the product first**. Development of S1 is unaffected. From S2 on, fiscal behavior is built as **configurable** (VAT/non-VAT, invoice fields, numbering) using the research candidates, and stays marked unvalidated. Release gate REL-15 still applies before any real customer trading.

## Other owner answers 2026-12-10
Product name **TindahanPOS**. English UI first. Payments: cash plus cashier-recorded GCash/Maya with a reference. Negative stock is allowed with a warning. Cashiers sign in by tapping their name and entering a 4–6 digit PIN. Spikes run first, on this Windows 10 dev PC, and are repeated on clean VMs later.

## Decisions (recommendation first; ✅ = answered)
| # | Decision | Recommendation |
|---|---|---|
| D1 | ~~**BIR software accreditation**~~ **DEFERRED by owner 2026-12-10: build the product first.** (UD-02): the vendor must hold a per-version accreditation, and the merchant's PTU/MIN is applied for via the supplier's eAccReg account | Commit to accreditation as a pilot prerequisite. Engage a PH tax practitioner now |
| D2 | ~~Pilot merchant tax profile (UD-01)~~ **DEFERRED by owner 2026-12-10** | Prefer a **non-VAT** pilot merchant. Have the practitioner confirm which e-invoicing wave (if any) applies to it |
| D3 | Pack→piece selling (UD-03) | ✅ **Answered 2026-12-10: included in the first usable version** |
| D4 | Statutory discounts (UD-07) | ✅ **Answered: senior/PWD discounts included.** Rules use the research candidates (FIS-17/18), marked unvalidated |
| D5 | Customer credit/utang (UD-04) | ✅ **Answered: deferred** (not selected for the first version) |
| D6 | Pilot hardware (UD-08) | ✅ **Answered: none yet, use the recommendation.** Buy before S2 printing work: one 80 mm ESC/POS USB printer with a drawer port (e.g. Xprinter XP-80 series), one 58 mm (e.g. Xprinter XP-58), one USB HID barcode scanner with Enter suffix, one cash drawer (RJ11 to the printer) |
| D7 | Code signing (UD-09) | Budget an OV certificate on a cloud HSM. Azure Artifact Signing is not available to PH publishers |
| D8 | Windows 10 support | ✅ **Answered: Windows 10 22H2 and Windows 11 both supported** (ENV-A10 added) |
| D9 | DESIGN.md direction | ✅ **Answered: light and plain accepted in principle.** Token values reviewed on the first checkout screen |
| D10 | Training store default | Keep it, unavailable after fiscal activation, with activation deleting training data (pending OD-104) |
| D12 | Weighed goods (UD-05), expiry/lot (UD-06), team (UD-10) | ✅ **Answered:** weighed goods included (decimal quantity); expiry/lot deferred; one developer + Claude, no target date |
| D11 | Git | ✅ **Answered: commit locally** (planning baseline, then each finished task). No remote |

## Pending / blocked
| Item | Status | Exact resume action |
|---|---|---|
| Skill command discovery | **Not verified**: the skills were installed mid-session | Open a new Claude Code session in this folder, type `/`, and check the list in tooling §9. Confirm that `/security-review` is still the built-in. Run `/context` and record the numbers in tooling §10 |
| Hallmark render checks | Blocked: no Chrome, and Edge launch failed | Install Chrome, or add puppeteer-core as a devDependency with `HALLMARK_PUPPETEER` when UI work starts |
| PowerShell 7 | Recommended (Spec Kit ≥ 1.6 will require it) | `winget install Microsoft.PowerShell` (owner action) |
| Fiscal validation | Research only (FIS-01…30 candidates; 14 open items marked for qualified review) | Qualified review of `docs/research/ph-fiscal-research.md` § open items |
| Spikes SPK-01, 05, 15 (gate G-A) | **Passed on the dev PC 2026-12-10** with 5 design amendments (ADR-0001 § Amendments; evidence in `specs/001-store-foundation/evidence/`) | Per-machine install done and passed (2026-12-10). Repeat on clean Win 10/11 VMs; then T004 accepts the ADR-0001 core stack. The spike is still installed: remove it with Apps & features → "TindahanPOS Spike" |
| Phase 1 setup (T005–T010) | **Done 2026-12-10** except the T009 install-time ACL check ([evidence](../specs/001-store-foundation/evidence/setup.md)) | Elevated install of `apps/desktop/release/TindahanPOS-Setup-0.1.0.exe` (needs the owner's UAC OK), then check the `%PROGRAMDATA%\TindahanPOS` ACL and keep-on-uninstall |
| Phase 2 foundation (T011–T025) | **Done 2026-12-10**: 97 unit/integration tests and 5 e2e pass (after the review fixes); `npm run verify` exit 0 ([evidence](../specs/001-store-foundation/evidence/phase2.md)) | – |
| Phase 3 US1 (T026–T033) | **Done in the dev build 2026-12-10**, reviewed and fixed: 158 tests, 8 e2e, `npm run fault` 9 passed ([evidence](../specs/001-store-foundation/evidence/us1-setup.md)) | T034/T027b on ENV-A |
| Phase 5 US6 (T043–T051, T050a) | **Done in the dev build 2026-12-10** ([evidence](../specs/001-store-foundation/evidence/us6-data-safety.md)); T046, T047 partly and T052 wait for ENV-A | Code review; owner confirms the `refused` mode and `problem` field |
| Phase 4 US2 (T035–T042c, T027a) | **Done in the dev build 2026-12-10**, reviewed and fixed: 228 tests + 25 todo, 13 e2e, `npm run fault` 15 passed ([evidence](../specs/001-store-foundation/evidence/us2-accounts.md)) | Owner confirms `settings.get` / `user.list` |
| Other spikes | Planned, not run | SPK-03 (T076) next; printing spikes before S2 |
| Spec Kit analyze | **Ran 2026-12-10** (independent, read-only): 48 findings (1 critical, 12 high). The critical one (in-app store deletion vs constitution II) and all high findings were fixed in the artifacts. Most medium/low ones were fixed too | The 26 requirement-quality items in `specs/001-store-foundation/checklists/reliability.md` await reviewer marking. Re-run `/speckit-analyze` after the owner's answers |
| Impeccable engine binary | Git-ignored (25 MB) | After a fresh clone, restore it per tooling §7 |

## Changed files (this session)
New: `CLAUDE.md`, `PRODUCT.md`, `DESIGN.md`, `.gitignore`, `.impeccable/config.json`, `.claude/skills/*` (16), `.claude/agents/impeccable-*` (5), `.claude/licenses/*`, `docs/**`, `specs/001-store-foundation/**`, `.specify/integrations/claude.manifest.json`.
Modified: `.specify/integration.json`, `.specify/init-options.json`, `.specify/.gitignore`, and the Spec Kit shared templates/scripts (invocation syntax only). The baseline is staged in git (not committed), so `git diff` shows the Spec Kit changes.
Outside the project: `C:\Users\Stat\src\pos-tooling-refs\` (reference clones). A transient `~/.claude/ecc/state.db` was created by a research trial and then deleted; this was verified.

## Evidence
- Tool hashes and smoke results: tooling §8–9. Research: `docs/research/`.
- Spikes: `specs/001-store-foundation/evidence/spk-*.md`.
- Phase 1: `evidence/setup.md`. Phase 2: `evidence/phase2.md`. Phase 3: `evidence/us1-setup.md`. Phase 4: `evidence/us2-accounts.md`.

## Next session prompt
> Read docs/handoff.md and specs/001-store-foundation/evidence/us2-accounts.md. Start Phase 5 (US6 data safety) of specs/001-store-foundation/tasks.md: failing tests first, then the code. Run `npm run verify`, `npm run e2e` and `npm run fault`, record the evidence, tick the tasks and commit locally.
