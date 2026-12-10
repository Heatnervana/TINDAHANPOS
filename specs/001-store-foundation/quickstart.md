# Quickstart validation: 001 Store Foundation

A validation and run guide that proves S1 end to end. **None of it can run yet**: there is no application code. Commands are the intended scripts, defined during implementation in `package.json`. Contracts: [contracts/commands.md](contracts/commands.md). Data: [data-model.md](data-model.md).

## Prerequisites
- Dev: Node 24 and npm 11 (as installed), Git, on Windows 10 or 11.
- Validation VMs ENV-A (Windows 11 x64) and ENV-A10 (Windows 10 22H2 x64): clean, with networking **disabled** and no Node/dev tools ([quality plan §1](../../docs/quality-release-plan.md#1-reference-environments)).

## 1. Automated suites (ENV-C)
| Step | Command (planned) | Expected |
|---|---|---|
| Unit + domain | `npx vitest run --project domain` | All green |
| Service (real SQLite) | `npx vitest run --project service` | Every permission-matrix cell, including the ✗ cells (SC-004); idempotent replay; `OP_ID_CONFLICT`; last-owner guard; override single-use and expiry |
| Persistence | `npx vitest run --project store-sqlite` | Migrations N→N+1 on the synthetic fixture; append-only triggers; chain verify detects an edit; backup verify |
| Fault injection | `npm run fault -- --scenario setup,user-create,migrate,backup --cycles 20` | SC-003: 0 corrupt stores, 0 partial owners, 0 partial backups |
| E2E (built app) | `npm run e2e` (packaged-build security: SPK-15 attack script) | US1–US8 happy paths plus permission-denied, keyboard-only |

## 2. Manual offline install (ENV-A)
1. Copy the installer to the VM by shared folder or ISO. **Disable networking.**
2. Install → expect Start-menu and desktop shortcuts and no network prompts (AC-101).
3. Complete setup; write down the recovery code (AC-102). Time it (SC-001 < 10 min).
4. Restart the VM → the app opens to sign-in (AC-105).
5. Create a manager and a cashier; sign in as the cashier; try "Audit history" → "Ask a manager" → approve → view; cancel once (US3).
6. Wrong PIN ×5 → a delay appears; restart the app → the delay persists (AC-204).
7. Back up now to a second virtual disk → verified (US7).
8. Install build N+1 over it → the upgrade snapshot exists, the data is intact (AC-601).
9. Uninstall → the data folder remains; reinstall → sign-in appears (AC-607).
10. Export the support bundle → scan with `npm run scan:bundle -- <file>` on ENV-C → no secrets (AC-801).

## 3. Evidence to record
Store the test reports, fault-run summaries, VM screenshots, timings and the bundle-scan output under `specs/001-store-foundation/evidence/` and link them in the checklist and [docs/handoff.md](../../docs/handoff.md).
