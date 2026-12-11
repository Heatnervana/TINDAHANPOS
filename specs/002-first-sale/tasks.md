---
description: "Task list for 002 First Sale"
---

# Tasks: First Sale

**Input**: Design documents from `/specs/002-first-sale/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/commands.md, quickstart.md

**Tests**: **Required.** The constitution's Development Workflow requires verified failure cases for rounding, denied access, duplicate submission and interrupted payment, and SC-004 to SC-007 need automated evidence. Within each story, test tasks come before implementation tasks and must fail first. Record the red run in the story's evidence file.

**Status**: IN PROGRESS. The plan was **not reviewed by the owner**. Implementation goes ahead under the owner's instruction to continue until there is a prototype (see plan.md Status).

**IDs**: task IDs are local to this list; outside it, cite them as S2/T012.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: US1–US6 from spec.md
- Evidence for each completed task goes in `specs/002-first-sale/evidence/` (link it when ticking)

## Path Conventions

The S1 monorepo (plan.md § Project Structure): `packages/{contracts,domain,service,store-sqlite}/src`, `packages/store-sqlite/migrations`, `apps/desktop/src/renderer/features`, `tests/e2e/specs`, `tools/fault`.

---

## Phase 1: Setup

- [x] T001 Create `specs/002-first-sale/evidence/` with a README that lists the evidence file of each story (us1-catalog.md … us6-day.md, polish.md) ✓ [evidence](evidence/README.md)
- [x] T002 [P] Add a synthetic S2 catalog helper for tests in `packages/service/test/catalog-fixture.ts`: a piece product, a pack of 20 with pieces, a weighed product, an exempt product and a product that is not senior/PWD-eligible (names and barcodes synthetic) ✓ [evidence](evidence/README.md)

---

## Phase 2: Foundational (blocking all stories)

### Tests first

- [x] T003 [P] Money tests in `packages/domain/test/money.test.ts`: `mulDivRound` halves away from zero (positive and negative), BigInt range, bounds (ADR-0002); `lineGross`; `percentOf`; `vatExclusive`/`vat` including 11214 → 10013/1201 and 14 → 13/1; `formatPeso` (`₱1,234.50`, raw `P1,234.50`). Seeded generated cases (R-201): VAT-exclusive + VAT = amount ✓ [evidence](evidence/README.md)
- [x] T004 [P] Pricing tests in `packages/domain/test/sale-pricing.test.ts`: ✓ [evidence](evidence/README.md)
  - every spec example: AC-304 weighed rounding; AC-317 split payment in either order; AC-502, AC-503, AC-508, AC-509 (the full table), AC-510;
  - line identity merging (FR-021);
  - refusals: whole quantities (FR-003a), a line gross of ₱0.00 or over ₱10,000,000.00, e-wallet total > net, cash short, more than one cash payment;
  - identities over seeded generated carts: gross − VAT removed − discount = net per line and per sale; e-wallet + received − change = net;
  - FR-043 VAT included and VAT-exempt sales.
- [x] T005 [P] Migration test in `packages/store-sqlite/test/migrate-0004.test.ts`: ✓ [evidence](evidence/README.md)
  - an S1 store at version 3 with synthetic audit entries upgrades to 4;
  - `verifyChain` ok and the `audit_head` triggers still fire;
  - new event codes are accepted;
  - append-only triggers refuse UPDATE/DELETE on `stock_movement`, `sale`, `sale_line`, `sale_payment`, `sale_discount`;
  - the `print_job` transition trigger allows only data-model.md's state-machine edges;
  - the `shift` close trigger and the one-open-shift index;
  - `sales_settings` defaults;
  - one `sale_series` row per register.

### Implementation

- [x] T006 `packages/domain/src/money.ts` (R-201) and export from `packages/domain/src/index.ts`; T003 green ✓ [evidence](evidence/README.md)
- [x] T007 `packages/domain/src/sale-pricing.ts`: `priceSale(lines, products, settings, discount?, payments)` → lines (gross, VAT removed, discount, net), totals (data-model.md `sale.gross`, `sale.vat_removed`, `sale.discount`, `sale.net`, `sale.vat_included`, `sale.vat_exempt_sales`), change, or a typed refusal; T004 green ✓ [evidence](evidence/README.md)
- [x] T008 `packages/store-sqlite/migrations/0004_first_sale.sql` and its registration in `packages/store-sqlite/src/migrations.ts`. It holds every table, index and trigger of data-model.md, and the `audit_entry` rebuild (R-202). Unpin any test that assumes 3 migrations. T005 green, and the S1 migration and upgrade tests still green ✓ [evidence](evidence/README.md)
- [x] T009 [P] Contracts in `packages/contracts/src/{command-types,commands,errors,events}.ts`: every command, payload, result and error code of contracts/commands.md, and the 8 new audit codes. Add a contract test that the result schemas never contain `idNumber`/`name` for stored results of `sale.complete` ✓ [evidence](evidence/README.md)
- [x] T010 [P] Permissions in `packages/domain/src/permissions.ts` (R-210): `catalog.manage`, `sale.sell`, `shift.closeAny`, `receipt.reprintAny`, `day.summary`, `settings.sales`, `printer.configure`. Add the S2 rows to the permission matrix test, with probes for each row of the spec matrix (they may stay `todo` until their story lands) ✓ [evidence](evidence/README.md)
- [x] T011 Sales settings in `packages/service/src/commands/sales-settings.ts`: `sales.getSettings`/`sales.updateSettings` per contracts. Owner for tax and discount (`settings.sales`), owner and manager for printer and width (`printer.configure`). Audited `settings.changed` with `{before, after}` of the changed fields for data-model.md `sales_settings.*`. Tests in `packages/service/test/sales-settings.test.ts` first ✓ [evidence](evidence/README.md)

**Checkpoint**: domain math, schema and contracts are in place; every later story builds on them.

---

## Phase 3: User Story 1 - Keep a minimal catalog (P1) 🎯 MVP part 1

**Goal**: owners and managers keep products; the till can look them up.
**Independent test**: spec US1 Independent Test.

### Tests first
- [x] T012 [P] [US1] `packages/service/test/catalog.test.ts`: AC-101 to AC-107, covering: ✓ [evidence](evidence/us1-catalog.md)
  - barcode rules (data-model.md `barcode.code`): unique across active and inactive products, `BARCODE_TAKEN` naming the product;
  - pack fields (data-model.md `product.pieces_per_pack`, `product.piece_price`);
  - opening stock once (`OPENING_STOCK_LOCKED`; data-model.md `stock_movement.kind`);
  - `product.updated` before/after detail;
  - a cashier refused and audited;
  - `product.lookup` by barcode and by name fragment (≥ 2 chars, ≤ 50 results, active only; "ñ" matches via data-model.md `product.search_name`);
  - opId replay.

### Implementation
- [x] T013 [US1] `packages/service/src/commands/catalog.ts`: `product.create`, `product.update`, `product.list`, `product.lookup`; registered in `packages/service/src/runtime.ts`. Stock is `sum(stock_movement.qty_milli)` (data-model.md `stock_movement.qty_milli`). T012 green ✓ [evidence](evidence/us1-catalog.md)
- [x] T014 [P] [US1] Products screen in `apps/desktop/src/renderer/features/products/ProductsScreen.tsx` and `ProductForm.tsx`: ✓ [evidence](evidence/us1-catalog.md)
  - list with search;
  - add/edit form with sell type, pack fields, weighed and barcodes;
  - stock shown as packs + pieces (AC-103);
  - turn off and on.

  Nav entry for `catalog.manage` in `apps/desktop/src/renderer/src/App.tsx`. Peso input parsing in `apps/desktop/src/renderer/lib/money-input.ts`, with a unit test
- [x] T015 [US1] e2e `tests/e2e/specs/s2-us1-catalog.spec.ts`: add the 3 quickstart products, find by barcode and name, change a price, turn one off. Evidence `evidence/us1-catalog.md` ✓ [evidence](evidence/us1-catalog.md) (combined into `tests/e2e/specs/s2-first-sale.spec.ts`; price change and turn-off covered by service tests only)

---

## Phase 4: User Story 2 - Open and close a shift (P1) 🎯 MVP part 2

**Goal**: one open shift per register, a blind close with expected and variance.
**Independent test**: spec US2 Independent Test.

### Tests first
- [x] T016 [P] [US2] `packages/service/test/shift.test.ts`, covering: ✓ [evidence](evidence/us2-shift.md)
  - AC-201 to AC-206: data-model.md `shift.float`; one open shift; `SHIFT_ALREADY_OPEN` naming who and since when; close computes expected and variance (data-model.md `shift.expected`, `shift.variance`); a cashier closing another's shift refused and audited; `SHIFT_CLOSED`; a closed shift read-only (trigger);
  - net cash from sales (once US3 lands: a test with sales);
  - opId replay;
  - a race of two opens from two sessions leaves one shift.

### Implementation
- [x] T017 [US2] `packages/service/src/commands/shift.ts`: `shift.current`, `shift.open`, `shift.close` (counted, expected, variance and closed state in one transaction, FR-011). T016 green ✓ [evidence](evidence/us2-shift.md)
- [x] T018 [P] [US2] Shift UI in `apps/desktop/src/renderer/features/shift/`: ✓ [evidence](evidence/us2-shift.md)
  - open dialog (float);
  - close dialog: count first, then expected and variance (blind count);
  - the till asks to open a shift when there is none, and names who has it otherwise.
- [x] T019 [US2] e2e `tests/e2e/specs/s2-us2-shift.spec.ts`: open ₱1,000.00, close with ₱990.00 → variance −₱10.00; a cashier cannot close the owner's shift. Evidence `evidence/us2-shift.md` ✓ [evidence](evidence/us2-shift.md) (combined into `s2-first-sale.spec.ts` with a ₱0.00 variance; the −₱10.00 case and the refused cashier are in service tests)

---

## Phase 5: User Story 3 - Sell for cash or a recorded e-wallet payment (P1) 🎯 MVP part 3

**Goal**: the till: scan/search → cart → pay → one-transaction, retry-safe completion.
**Independent test**: spec US3 Independent Test.

### Tests first
- [x] T020 [P] [US3] `packages/service/test/sale.test.ts`, covering: ✓ [evidence](evidence/us3-sale.md)
  - AC-301 to AC-317 at the service level;
  - everything saved in one transaction: sale, lines, payments, movements (pack = qty × pieces-per-pack × 1000; data-model.md `stock_movement.qty_milli`), print job (`pending`, data-model.md `print_job.copy` original), `till_result`, `sale.completed` audit;
  - sale numbers gap-free across refused attempts (data-model.md `sale_series.next_no`);
  - same-opId replay returns the stored result with no second row anywhere (AC-309);
  - every refusal code saves nothing: `NO_OPEN_SHIFT`, `SHIFT_NOT_YOURS` (audited), `SHIFT_CHANGED`, `PRICE_CHANGED`, `PRODUCT_INACTIVE`, `TOTAL_CHANGED`, `PAYMENT_SHORT`, `VALIDATION`;
  - a new opId after a refusal succeeds once (FR-023a);
  - negative stock allowed;
  - data-model.md `sale` CHECKs hold;
  - the stored result has no personal data;
  - `sale.pendingResult`/`sale.ackResult` (FR-029): visible to the seller, a manager and the owner only;
  - `sale.get`/`sale.list`: a cashier sees only their own sales;
  - the training store keeps its own series.
- [x] T021 [P] [US3] Fault test `tools/fault/sale.fault.ts` with child `tools/fault/sale-child.ts` (R-214): kills at the fixed points and at random. After each kill: no partial sale, no gap in the series, stock and shift sums agree with the sales, and a same-opId retry returns the stored result. Counts per SC-004; added to `npm run fault` ✓ [evidence](evidence/us3-sale.md)
- [x] T022 [P] [US3] Till cart logic tests in `apps/desktop/src/renderer/features/till/cart.test.ts`: ✓ [evidence](evidence/us3-sale.md)
  - add by scan (merging identical lines; a weighed line is always new);
  - quantity change, remove, clear;
  - totals via `priceSale`;
  - the negative-stock warning flag;
  - opId kept until a response, new after a rejection (FR-023a).

### Implementation
- [x] T023 [US3] `packages/service/src/commands/sale.ts`: `sale.complete` (R-203), `sale.pendingResult`, `sale.ackResult`, `sale.get`, `sale.list`; registered in the runtime. T020 green ✓ [evidence](evidence/us3-sale.md)
- [x] T024 [US3] Till cart model in `apps/desktop/src/renderer/features/till/cart.ts` (pure, uses `priceSale`); T022 green ✓ [evidence](evidence/us3-sale.md)
- [x] T025 [US3] Till screen in `apps/desktop/src/renderer/features/till/TillScreen.tsx` with `ScanField.tsx`, `CartTable.tsx`, `WeightDialog.tsx`, `PaymentDialog.tsx` and `SaleResult.tsx`: ✓ [evidence](evidence/us3-sale.md)
  - one focused scan/search field (R-205); search results picked with the keyboard; the AC-302 message;
  - total always visible; negative-stock warning;
  - payment: cash received, GCash/Maya with reference, change;
  - completion with the confirmed net and change; refusals keep the cart and show a plain message;
  - the result panel with print state, acknowledged with `sale.ackResult`;
  - `sale.pendingResult` checked on mount, unlock and reconnect (FR-029);
  - the cart dropped on switch user (R-208).

  Till is the Home page for a signed-in person with `sale.sell`
- [x] T026 [US3] e2e `tests/e2e/specs/s2-us3-sale.spec.ts`: ✓ [evidence](evidence/us3-sale.md) (combined into `s2-first-sale.spec.ts`)
  - the quickstart sale (scan, search, 3 pieces, 0.750 kg, cash, change);
  - a GCash + cash split;
  - an unknown barcode;
  - a price changed during the sale → `PRICE_CHANGED`, then completed once;
  - a restart after a completed sale shows its result first (AC-315).

  Evidence `evidence/us3-sale.md`

---

## Phase 6: User Story 4 - Receipts, printing and reprint (P1)

**Goal**: durable print after commit, preview and Windows printers, reprint.
**Independent test**: spec US4 Independent Test.

### Tests first
- [x] T027 [P] [US4] Receipt tests in `packages/domain/test/receipt.test.ts`: ✓ [evidence](evidence/us4-receipt.md)
  - FR-033 content;
  - widths 32/48 with wrapping (AC-405);
  - REPRINT with time;
  - TRAINING top and bottom;
  - the senior/PWD section with a signature line;
  - VAT lines only in a VAT store;
  - the disclaimer on every variant;
  - the FR-035 denylist finds nothing after the allowlist is removed (R-213, using `packages/domain/src/receipt-wording.ts`).
- [x] T028 [P] [US4] Print queue tests in `packages/service/test/print.test.ts` with a fake printer adapter: ✓ [evidence](evidence/us4-receipt.md)
  - printing only after commit (AC-401);
  - the claim is atomic: a retry racing the queue prints once (data-model.md `print_job.state`);
  - `failed` → retry prints the original (AC-402);
  - `printing` at start → `unknown`, never printed again (AC-403);
  - reprint = a new job marked REPRINT, opId-idempotent, audited `receipt.reprinted`, recording the job it follows (FR-034);
  - a cashier reprints only their own sales;
  - `print.failed`/`print.unknown` audited without receipt text;
  - the sale is never changed by printing.
- [x] T029 [P] [US4] Fault test `tools/fault/print.fault.ts`: a kill while `printing` → `unknown` after start, and no sale ever has two copies without REPRINT (AC-407) ✓ [evidence](evidence/us4-receipt.md)

### Implementation
- [x] T030 [US4] `packages/domain/src/receipt.ts` and `receipt-wording.ts`; T027 green ✓ [evidence](evidence/us4-receipt.md)
- [x] T031 [US4] `packages/service/src/jobs/print.ts` (R-204): queue, claim, finish, start-up recovery, and the preview adapter (atomic file under `<data>/receipts/`, 30-day clean-up). Plus `packages/service/src/commands/receipt.ts`: `print.retry`, `receipt.reprint`, `print.jobs`, `receipt.preview`. Woken by `sale.complete` through `onCommit`. T028 green ✓ [evidence](evidence/us4-receipt.md)
- [x] T032 [US4] Windows raw printer adapter in `packages/service/src/jobs/windows-printer.ts`: a PowerShell + winspool P/Invoke script, exit codes mapped to `failed`/`unknown`, a timeout gives `unknown`, ESC/POS init/cut, CP437, `P` for the peso sign. Unit test of the byte builder and the exit-code mapping; the real device waits for UD-08 (recorded) ✓ [evidence](evidence/us4-receipt.md) (unit test written after the adapter; no device test, UD-08)
- [x] T033 [US4] Window: ✓ [evidence](evidence/us4-receipt.md)
  - the receipt preview panel in the till result;
  - a "Receipts" list (today's sales, print state, retry, reprint) in `apps/desktop/src/renderer/features/till/ReceiptsPanel.tsx`;
  - Settings → Printer (kind, Windows printer name, width) for `printer.configure`.
- [x] T034 [US4] e2e `tests/e2e/specs/s2-us4-receipt.spec.ts`: the preview text at 48 and 32 characters, a reprint says REPRINT, a printer set to a missing Windows name gives "did not print", the sale is kept, and a retry after switching back to preview prints. Evidence `evidence/us4-receipt.md` ✓ [evidence](evidence/us4-receipt.md) (combined into `s2-first-sale.spec.ts`; 32 columns and the missing Windows printer are in service tests only)

---

## Phase 7: User Story 5 - Senior citizen / PWD discount (P2)

**Goal**: the configurable, unvalidated discount, with ID capture.
**Independent test**: spec US5 Independent Test.

### Tests first
- [x] T035 [P] [US5] `packages/service/test/scpwd.test.ts`, covering: ✓ [evidence](evidence/us5-scpwd.md) (written after the code; no red run)
  - AC-501 validation (data-model.md `sale_discount.id_number`, `sale_discount.customer_name`, `sale_discount.kind`);
  - AC-502, AC-503 and AC-509 through `sale.complete` in a non-VAT and a VAT store;
  - AC-504 ineligible lines;
  - AC-505 settings change audited, with past sales unchanged (settings snapshot);
  - AC-312 `TOTAL_CHANGED` after a rate change;
  - FR-042: the ID and name are absent from the audit detail, `operation_result`, the logs and a support bundle (run `scanBundle` with them as known secrets).

### Implementation
- [x] T036 [US5] Discount in `sale.complete` (records data-model.md `sale_discount.*` and the settings snapshot `sale.settings_json`); T035 green ✓ [evidence](evidence/us5-scpwd.md)
- [x] T037 [US5] Window: ✓ [evidence](evidence/us5-scpwd.md)
  - `DiscountDialog.tsx` in the till (type, ID number, name);
  - the discount lines in the cart;
  - Settings → "Sales and tax (unvalidated)" for the owner, with the FR-040 notice, the tax status, VAT rate, discount rate and VAT-removal switch.
- [x] T038 [US5] e2e `tests/e2e/specs/s2-us5-scpwd.spec.ts`: AC-502 in the default non-VAT store; switch to VAT and check AC-503 on the receipt preview; the receipt shows the ID, the name and the signature line. Evidence `evidence/us5-scpwd.md` ✓ [evidence](evidence/us5-scpwd.md) (file `s2-scpwd.spec.ts`)

---

## Phase 8: User Story 6 - Day summary (P2)

**Goal**: the day's money for a Manila business date.
**Independent test**: spec US6 Independent Test.

### Tests first
- [x] T039 [P] [US6] `packages/service/test/day-summary.test.ts`, covering: ✓ [evidence](evidence/us6-day.md)
  - AC-601 identities over several sales and shifts;
  - AC-602 23:59:59 / 00:00:00 Manila (data-model.md `sale.business_date`);
  - AC-605 a shift across midnight (data-model.md `shift.business_date`);
  - AC-603 a cashier refused and audited;
  - AC-604 training;
  - VAT figures only in a VAT store.

### Implementation
- [x] T040 [US6] `packages/service/src/commands/day-summary.ts` (R-207); T039 green ✓ [evidence](evidence/us6-day.md)
- [x] T041 [US6] Day summary screen in `apps/desktop/src/renderer/features/day/DaySummaryScreen.tsx` (date picker, default today in Manila; a shift table; TRAINING marker), with a nav entry for `day.summary` ✓ [evidence](evidence/us6-day.md)
- [x] T042 [US6] e2e `tests/e2e/specs/s2-us6-day.spec.ts`: 3 sales over 2 shifts; the summary equals the sums. Evidence `evidence/us6-day.md` ✓ [evidence](evidence/us6-day.md) (combined into `s2-first-sale.spec.ts`: one sale, one shift)

---

## Phase 9: Polish & cross-cutting

- [x] T043 [P] Wording check (SC-007, R-213): `apps/desktop/src/renderer/wording.test.ts` scans the renderer's string literals against the FR-035 denylist; every receipt variant in T027. Evidence `evidence/polish.md` ✓ [evidence](evidence/polish.md)
- [x] T044 [P] Performance on the dev PC (SC-002, SC-003): 5,000 synthetic products; time barcode lookup and `sale.complete` (p95). Record the numbers; ENV-B stays open. Evidence `evidence/polish.md` ✓ [evidence](evidence/polish.md) (dev PC only; ENV-B open)
- [x] T045 [P] Accessibility smoke on the till: keyboard-only sale, visible focus, accessible names (FR-061). Evidence `evidence/polish.md` ✓ [evidence](evidence/polish.md)
- [x] T046 Code review of S2 (workflow, verified findings), and fixes. Evidence `evidence/review.md` ✓ [evidence](evidence/review.md)
- [x] T047 Full verification: `npm run verify`, `npm run e2e`, `npm run fault`, with results recorded in `evidence/polish.md` ✓ [evidence](evidence/polish.md)
- [x] T048 Run the prototype (quickstart.md "Run the app") and record it. Update `docs/handoff.md`, `CLAUDE.md` status and `docs/product-plan.md` S2 status. State that the owner has not reviewed the S2 spec and plan, and list the Open Decisions ✓ [evidence](evidence/polish.md)

- [x] T049 Change control (owner decision 2026-12-11, spec Change log): "continues past midnight" also marks a shift still open after midnight of its opening date, in `packages/service/src/commands/day-summary.ts`; tests in `packages/service/test/day-summary.test.ts` first ✓ [evidence](evidence/us6-day.md)

---

## Dependencies & Execution Order

### Phase Dependencies
Setup → Foundational (T003–T011) → US1 → US2 → US3 → US4 → {US5, US6} → Polish.
- US3 needs US1 (products) and US2 (shifts).
- US4's print job row is created by US3's `sale.complete`, but its queue and receipt are US4.
- US5 extends `sale.complete` and the till.
- US6 reads sales and shifts.

### Within each story
Tests (fail first, red run recorded) → domain/service → window → e2e → evidence.

### Parallel Opportunities
- Foundational: T003, T004 and T005 in parallel; T009 and T010 in parallel with T006–T008.
- In each story, its test tasks [P] in parallel.
- US5 and US6 in parallel after US4. **Contracts, permissions and migrations stay single-owner (the coordinator).**

## Parallel Example: User Story 3
```text
T020 sale.test.ts  ║  T021 sale.fault.ts  ║  T022 cart.test.ts
```

## Implementation Strategy

### MVP First
Foundational + US1 + US2 + US3 + US4: a cashier can sell for cash or e-wallet and get a receipt preview. That is the prototype the owner asked for.

### Incremental Delivery
Then US5 (discount) and US6 (day summary), then polish. S2 is accepted only when every AC and SC has linked evidence and the owner has reviewed the spec's Open Decisions.

## Notes
- Do not tick a task without a linked evidence file or test name.
- Fiscal parts stay configurable and unvalidated. Never add wording that claims compliance (FR-035).
