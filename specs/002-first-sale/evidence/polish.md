# Evidence: S2 polish (T043–T048)

Date: 2026-12-11 · Dev PC (Windows 10 Pro 19045, Node 24, npm 11) · Synthetic data only.

## T043 Wording (FR-035, SC-007)
- `packages/domain/src/receipt-wording.ts` holds the one denylist; `wordingViolations` takes the disclaimer out first, so "THIS IS NOT AN OFFICIAL RECEIPT OR INVOICE" is allowed and "official receipt" anywhere else is not.
- `apps/desktop/src/renderer/wording.test.ts`: parses every renderer source file with the TypeScript parser and checks every string literal, template part and JSX text. **2 passed** (written after the screens): no violations, and a planted claim is found. It is type-checked with Node types (`tsconfig.node.json`), excluded from the web build.
- Receipts: every variant in `domain/test/receipt.test.ts` (T027).

## T044 Performance on the dev PC (SC-002, SC-003)
`packages/service/perf/s2.perf.ts`, run by hand with `npx vitest run --config vitest.perf.config.ts`. 5,000 synthetic piece products with barcodes (created through `product.create`, 28.9 s), then 300 rounds in the service with a real SQLite file (no window, IPC or printing):

| Measure | p95 | Spec target (ENV-B) |
|---|---|---|
| Barcode lookup | 4.0 ms | scanned item in the cart < 300 ms (SC-002) |
| Name search ("Item 123 ") | 4.4 ms | — |
| `sale.complete`, 3 lines, cash | 20.7 ms (max 110.9 ms) | < 500 ms p95 (SC-003) |

These are dev-PC numbers inside the service. The window round trip is not included, and the minimum PC (ENV-B) is still to be measured.

## T045 Accessibility smoke (FR-061)
`tests/e2e/specs/s2-keyboard.spec.ts`, **1 passed** (written after the screens): open the shift, scan twice, F9, cash, Enter, then "New sale" with the keyboard only. Focus lands on the float, the scan field, the cash field and "New sale" in turn. Each of them matches `:focus-visible` and draws an outline or a ring, and so do the next 4 Tab stops. Every visible button and field on the till has an accessible name at each step. This is not a full WCAG audit; no screen reader was used.

## T046 Code review
See [review.md](review.md).

## T047 Full verification (after the review fixes)
| Check | Result |
|---|---|
| `npm run verify` (typecheck, lint, format, unit tests) | **64 files, 581 passed, 3 todo** (final run, after the day-summary fix). The first run after the fixes had 4 timeouts (5 s) in store-building service tests under load; they passed alone (108/108), and the service project's timeout is now 20 s |
| `npm run e2e` | **25 passed** (1.2 min) |
| `tests/e2e/specs/s2-scpwd.spec.ts` (added after that run) | **1 passed** |
| `npm run fault` | **6 files, 38 tests passed**, 867 s (sale: 100 fixed-point and 20 random kills plus 1,000 repeats; printing: 20 kills while printing; the S1 harnesses) |

Not run: the ENV-A/ENV-B virtual machines (power cuts, minimum PC).

## T048 Prototype run
2026-12-11 14:03 (Manila): `npm run dev -w @tindahanpos/desktop` started the dev build. The "TindahanPOS" window opened on the owner's desktop with a fresh dev data folder (`%APPDATA%\@tindahanpos\desktop\dev-data`, first-run setup). It was left running for the owner to try with [quickstart.md](../quickstart.md). The same flow is automated in `s2-first-sale.spec.ts` (passed above).

Status lines updated: `docs/handoff.md`, `CLAUDE.md` and the S2 row of `docs/product-plan.md`. Each says the owner has not reviewed the S2 spec, plan and tasks.
