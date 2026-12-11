# Implementation Plan: First Sale

**Branch**: `002-first-sale` (work stays on `master`, as in S1) | **Date**: 2026-12-11 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/002-first-sale/spec.md`

**Status**: Draft, **not reviewed by the owner**. The owner asked to keep building until there is a working prototype, so implementation goes ahead on this plan. The owner should review it, its [Open Decisions](spec.md#open-decisions) and the fiscal defaults before any pilot. The fiscal parts are configurable and unvalidated (UD-01/UD-02 deferred, "build first").

## Summary

S2 adds selling to the S1 foundation on one PC:
- a catalog (piece, pack→piece and weighed products, barcodes, opening stock);
- shifts with a float and a blind close;
- a keyboard-and-scanner till with a cart;
- cash and recorded e-wallet payments;
- a configurable, unvalidated senior/PWD discount and VAT;
- one retry-safe `sale.complete` command that saves everything in one SQLite transaction;
- a durable print queue that prints after the commit, to a preview printer or a Windows printer;
- reprint;
- a day summary.

Every amount comes from one domain money module (ADR-0002) that both the service and the till use, so the till shows exactly what the service saves.

## Technical Context

**Language/Version**: TypeScript 7.x (type checks through `tools/tsc7.ts`), Node 24 as embedded in Electron 45; unchanged from S1

**Primary Dependencies**: unchanged from S1 (Electron 45, React 19, Tailwind 4, zod 4, better-sqlite3 13). **No new dependency.** ADR-0002 suggests fast-check for property tests, but S2 uses seeded generated cases instead (research R-201), because installing packages needs the owner's approval

**Storage**: the S1 per-store SQLite file. Migration **0004** adds the S2 tables and rebuilds `audit_entry` to widen its event list (R-202)

**Testing**: Vitest per package against real SQLite files; the Node fault harness (`tools/fault`) for crash during commit and during printing; Playwright `_electron` for the till

**Target Platform**: Windows 10 22H2 / 11 x64

**Project Type**: desktop app (npm-workspaces monorepo, architecture §3)

**Performance Goals**: SC-002 scan to cart < 0.3 s for 5,000 products; SC-003 completion p95 < 0.5 s on ENV-B. Measured on the dev PC now; ENV-B later (T071-style)

**Constraints**: offline; integer centavos and milli-units only; print after commit; all permissions in the service; 1366×768 at 100–150%; keyboard and scanner only

**Scale/Scope**: 5,000 products, ~300 sales a day, 1 register; about 16 new commands; 5 new screens (till, products, shift, day summary, sales settings/printer)

## Constitution Check

*GATE: must pass before Phase 0. Re-checked after Phase 1.*

| Principle | Applies | How the plan meets it | Pre | Post-design |
|---|---|---|---|---|
| I Transaction Accuracy | **Yes** | Integer centavos and milli-units; one domain module (`packages/domain/src/money.ts`) owns rounding, VAT and percentages (FR-021, FR-040a); every amount, setting and receipt header is stored on the sale (FR-028); currency `PHP` per sale | ✅ | ✅ |
| II Accountable Access and Audit | **Yes** | New permissions in the domain matrix, enforced in the service; product, shift, sale, reprint and settings changes audited in the same transaction; sales, lines, payments and movements append-only (triggers) | ✅ | ✅ |
| III Payment and Customer Data | **Yes** | No card data. E-wallets are recorded only (reference, amount). The senior/PWD ID number and name are stored only on the sale's discount record. They are kept out of audit detail, logs and the support bundle (FR-042). Preview receipt files are deleted after 30 days and are not bundled | ✅ | ✅ |
| IV Recovery and Reconciliation | **Yes** | `sale.complete` uses opId replay; one transaction (FR-024); print job written in it and claimed atomically (FR-030); unknown print outcomes never print a second original (FR-031); an unacknowledged-result marker survives a crash (FR-029); shift expected/variance; day summary reconciles net = cash + e-wallets. E-wallet payments are recorded as confirmed by the cashier: there is no provider, so no outcome is ever pending | ✅ | ✅ |
| V Cashier Usability | **Yes** | The total due is always visible; the outcome is shown as saved / refused, and printing is shown separately; refusals keep the cart; keyboard and scanner only; accessible names | ✅ | ✅ |
| Operating constraints | **Yes** | Rounding, tax and discount rules are defined in the spec (as unvalidated settings). Reports use the Manila business date. Stock movements trace to sale lines. Offline tenders are cash and a recorded e-wallet. Restore stays S4, as in S1 | ✅ | ✅ |
| Development workflow | **Yes** | Acceptance IDs per story. Failure cases are explicit tasks: rounding table tests, denied access, duplicate submission, interrupted commit and print. Synthetic data only | ✅ | ✅ |

No violations. Complexity Tracking is empty.

## Project Structure

### Documentation (this feature)

```text
specs/002-first-sale/
├── plan.md              # This file
├── research.md          # Phase 0: decisions R-201…R-214
├── data-model.md        # Phase 1: migration 0004 tables, triggers, state machines
├── quickstart.md        # Phase 1: run and validation guide
├── contracts/
│   └── commands.md      # Phase 1: S2 commands, rejection codes, audit codes
├── checklists/
│   └── requirements.md  # Spec quality (from /speckit-specify)
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
packages/domain/src/
├── money.ts             # rounding, percentages, VAT extraction, peso formatting (R-201)
├── sale-pricing.ts      # priceSale(cart, catalog, settings) → lines, totals, payments check (FR-021…FR-043)
├── receipt.ts           # renderReceipt(savedSale, width, copy) → lines of text (FR-033, FR-035)
├── receipt-wording.ts   # FR-035 allowlist and denylist (shared test fixture)
└── permissions.ts       # + S2 permissions
packages/contracts/src/  # + S2 command schemas, results, error codes, audit codes
packages/store-sqlite/migrations/0004_first_sale.sql
packages/service/src/
├── commands/catalog.ts  # product.* commands and lookups
├── commands/shift.ts    # shift.open / shift.close / shift.current
├── commands/sale.ts     # sale.complete, sale.pendingResult, sale.ackResult, sale.get, sale.list
├── commands/receipt.ts  # print.retry, receipt.reprint, print.jobs
├── commands/sales-settings.ts
├── commands/day-summary.ts
└── jobs/print.ts        # print queue, claim/finish, start-up recovery, printer adapters (R-204)
apps/desktop/src/renderer/features/
├── till/                # till screen, cart, payment and discount dialogs, result panel
├── products/            # product list and form
├── shift/               # open and close
├── day/                 # day summary
└── settings/            # + sales settings and printer sections
tests/e2e/specs/s2-*.spec.ts
tools/fault/sale.fault.ts, tools/fault/print.fault.ts
```

**Structure Decision**: the S1 layout, extended. The pricing and receipt functions live in `packages/domain`, so the till and the service compute the same numbers. The till shows a preview, and the service recomputes and is authoritative (FR-023).

## Phase notes

- **Phase 0** ([research.md](research.md)): done.
- **Phase 1** ([data-model.md](data-model.md), [contracts/commands.md](contracts/commands.md), [quickstart.md](quickstart.md)): done.
- **Spike gate G-C** (printing SPK-06…SPK-10, scanner SPK-11): **not met**; there are no devices yet (UD-08). S2 builds the preview printer and the Windows raw path behind one interface (R-204). Device qualification moves to S4, and ADR-0001's printing section stays proposed. Recorded, not hidden.
- **Design**: screens use the existing S1 components and tokens; no redesign.

## Complexity Tracking

None.
