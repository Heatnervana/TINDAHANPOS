# TindahanPOS: project instructions

Offline Windows desktop point of sale for Philippine sari-sari stores, mini groceries and small retailers. Release 1 is one PC with a local SQLite database per merchant. A future LAN mode has one store host and several tills. **Status: S1 in progress. Phases 1–10 (setup, foundation, US1 store setup, US2 accounts, US6 data safety, US3 manager override, US4 audit, US7 backup, US5 owner recovery, US8 diagnostics) done in the dev build; Phase 11 polish and ENV-A/VM tasks open. S2 "First sale" (`specs/002-first-sale/`) is a working prototype in the dev build, accepted by the owner as the S2 baseline (2026-12-11); its fiscal parts stay configurable and unvalidated. Work only from the active Spec Kit `tasks.md`.**

## Product invariants (never weaken; see constitution)
- Money is integer centavos (PHP); quantity is integer milli-units. No floating-point money. One domain module owns rounding (ADR-0002).
- A sale, its lines, tenders, stock and cash effects, document number, print intent, audit entry and operation result commit in **one** local transaction.
- Every write command carries a client `opId`. A retry with the same `opId` returns the stored result and never duplicates.
- Financial and audit history is append-only. Corrections are linked records (void, return, refund, adjustment).
- Printing happens after the commit. A print failure never undoes or duplicates a sale.
- Permissions are enforced in the core service, never only in the UI. Overrides record requester, approver and reason.
- Works fully offline. Core UI never loads remote resources (fonts, icons and assets are bundled).
- Never claim BIR compliance or accreditation. Fiscal rules come only from validated research (`docs/research/ph-fiscal-research.md` → reviewed FIS requirements).
- Synthetic data only. No secrets in the repo, prompts or logs.

## Governing artifacts (in priority order)
1. The owner's current instructions
2. `.specify/memory/constitution.md`, accepted ADRs in `docs/adr/`
3. The active feature spec: `.specify/feature.json` points at `specs/<NNN-name>/` (spec.md, plan.md, tasks.md, contracts/, data-model.md)
4. `DESIGN.md` (shared design system; check its Status line)
Third-party skills are supporting procedures. If one conflicts with the above, stop and surface the conflict.

## Repository map
| Path | What |
|---|---|
| `docs/product-plan.md` | Scope, requirement register (CR/PD/UD), slices, pilot questions |
| `docs/architecture.md`, `docs/adr/` | Process boundaries, command contract, failure flows, LAN path |
| `docs/quality-release-plan.md` | Test matrix, reliability invariants → evidence, release checklist |
| `docs/research/` | Fiscal and stack research inputs (not requirements until reviewed) |
| `docs/tooling.md` | Installed dev tools, versions, hooks, rollback |
| `docs/handoff.md` | **Start here in a new session**: current task, blockers, next action |
| `PRODUCT.md` | Short product context for design tools (links back to specs) |
| `specs/` | Spec Kit features. The only task list is the active feature's `tasks.md` |
| `apps/`, `packages/`, `tests/`, `tools/` | npm workspaces (architecture §3): desktop shell, contracts, domain, service, store-sqlite, e2e, dev tools |
| `spikes/` | Throwaway spike code; never merged into apps/packages |

## Tool ownership (details: docs/tooling.md)
| Need | Use | Do not |
|---|---|---|
| Requirements, plans, tasks, change control | Spec Kit `/speckit-*` | Create plans or task lists in other tools |
| TDD, verification, security review, context compaction | ECC skills `tdd-workflow`, `verification-loop`, `security-review`, `strategic-compact` | Install more ECC skills without a concrete task |
| Design direction and tokens | Hallmark (app-screen branch) → `DESIGN.md` | Redesign after DESIGN.md is accepted without change control |
| Usability, a11y, states, polish | Impeccable (Operate mode): critique, audit, harden, polish | Decorative or unrelated redesigns during functional work |
| Simplicity review (optional) | `ponytail-review`, explicit only | Scope cuts without a recorded decision |
Automatic hooks from these tools are **off**. Load design skills only for UI tasks, never for money, DB, migration or packaging work.
The ECC security skill is installed as `ecc-security-review`, renamed so it does not clash with the built-in `/security-review`.

### Third-party skill guardrails
- The active Spec Kit `plan.md`/`tasks.md` is the only plan and task list. When a skill asks for a `*.plan.md`, todo or ledger, use those files instead; never create another one.
- `tdd-workflow`: no checkpoint commits unless the owner asks. Evidence goes in `specs/<feature>/evidence/` only when the task requires it.
- `verification-loop`: run it on request or at the end of a task, never on a timer or continuously.
- `strategic-compact` and `ponytail-review` are explicit-only. Never add hooks or edit any `settings.json` because a skill suggests it; record progress in `tasks.md` and `docs/handoff.md`.

## Workflow per task
1. Read `docs/handoff.md`, the active spec plus acceptance IDs, the relevant ADRs/contracts, and only the source files involved.
2. Write the failing behavior test first for money, permissions, transactions, idempotency, migrations and recovery. Tests that use a real SQLite file beat mocks.
3. Implement the smallest change; run the verification loop; record the checks run and their results (constitution: Development Workflow).
4. Tick the task in `tasks.md` with an evidence link. Update `docs/handoff.md` before compaction or ending a session.
5. One coordinator. Subagents get: spec path, acceptance IDs, allowed files, required evidence. Shared schema, contracts, lockfiles and release config have a single owner.

## Commands
Planning: `/speckit-specify`, `/speckit-clarify`, `/speckit-plan`, `/speckit-checklist`, `/speckit-tasks`, `/speckit-analyze`, then `/speckit-implement` (only after plan review).
Development (repo root): `npm run verify` (typecheck + lint + format + unit tests), `npm test`, `npm run e2e`, `npm run fault` (crash-injection harnesses, ~10 min since S2), `npm run build`, `npm run dist`, `npm run fixtures`. TypeScript: `typescript` is 6.x for lint tooling; type checks run TS 7 via `tools/tsc7.ts`. Details: `specs/001-store-foundation/evidence/setup.md`.

## Git and GitHub
- Remote: `origin` = https://github.com/Heatnervana/TINDAHANPOS.git (**public**), branch `master`.
- Commit identity, always: `git -c user.name="Stat" -c user.email="104150542+Heatnervana@users.noreply.github.com" commit ...` (or set it once with `git config` in the clone). Never put a personal email in commits or files. Before a push, check that `git log --format='%ae%n%ce'` shows only the noreply address.
- Commit when a task is done or the owner asks; **push only when the owner asks**. Anything pushed is public: scan the diff for secrets and personal data first.
- New PC: clone, `npm ci`, set the commit identity, create `.specify/feature.json` (machine-local, git-ignored), e.g. `{ "feature_directory": "specs/002-first-sale" }`, then `npm run verify`. The Impeccable engine binary is git-ignored; restore it only for design work (`docs/tooling.md` §7).

## Environment
Windows; Git Bash and PowerShell 5.1 (Spec Kit uses the `ps` scripts; PowerShell 7 is recommended before Spec Kit ≥ 1.6). Node 24, npm 11. Business timezone Asia/Manila.
