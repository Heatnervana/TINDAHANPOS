# Evidence: S2 First Sale

Date: 2026-12-11 · Machine: owner's dev PC (Windows 10 Pro 19045, Node 24, npm 11) · Data: synthetic only.

**Review status.** The S2 spec, plan and tasks were built before the owner reviewed them, because the owner asked to keep going until a prototype exists (“just continue until we have a prototype”, “keep going”). After the prototype, on 2026-12-11, the owner went through the open decisions and **accepted S2 as the baseline** (spec Change log). The fiscal parts stay configurable and unvalidated (UD-02 deferred: “build first”). Nothing here claims BIR compliance.

## Setup (T001, T002)
- No new dependency. fast-check was not added; generated tests use the seeded PRNG `seededRandom` (mulberry32) in `packages/domain/src/money.ts`.
- Migration `0004_first_sale.sql` is registered as migration 4. It rebuilds `audit_entry` to add the 8 S2 event codes (research R-202).
- Gate G-C (printing spikes on real devices) is not met: there are no devices. S2 prints through the preview printer; the Windows raw path is tested up to the bytes and the outcome rules (UD-08).

## Test-first record (honest)
| Test | First run | Then |
|---|---|---|
| `domain/test/money.test.ts` | red: 8 failed, 1 passed | 11 passed |
| `domain/test/sale-pricing.test.ts` | red: 18 of 18 failed | 18 passed |
| `store-sqlite/test/migrate-0004.test.ts` | the SQL was written first; red was produced by unregistering 0004: 8 of 8 failed | 8 passed (store-sqlite 54) |
| `service/test/sales-settings.test.ts` | red: 5 failed, 1 passed | 6 passed |
| `service/test/catalog.test.ts` | red: 10 of 10 | 10 passed |
| `service/test/shift.test.ts` | red: 7 of 7 | 7 passed |
| `service/test/sale.test.ts` | red: 12 of 12 | 12 passed (one test payload fixed: it sent a negative confirmed change, which the schema refuses first) |
| `domain/test/receipt.test.ts` | red: the module did not exist (suite failed to load) | 7 passed |
| `service/test/print.test.ts` | written before the queue, but **first run after** it: 7 failed, 2 passed, all from a lost-wake bug in the queue | 9 passed after the fix |
| `service/test/day-summary.test.ts` | red: 3 of 3 | 3 passed |
| `desktop …/till/cart.test.ts` | red: the module did not exist | 7 passed |
| `desktop lib/money-input.test.ts` | **not test-first**: written with the code, 3 passed on the first run | — |
| `service/test/scpwd.test.ts` | **after the code** (the discount was implemented with `sale.complete`): first run 4 passed, 1 failed on a test helper | 5 passed |
| `service/test/windows-printer.test.ts` | **after the code**: 5 passed on the first run | — |
| `desktop wording.test.ts` | after the code: 2 passed | — |

## Per story
- [us1-catalog.md](us1-catalog.md), [us2-shift.md](us2-shift.md), [us3-sale.md](us3-sale.md), [us4-receipt.md](us4-receipt.md), [us5-scpwd.md](us5-scpwd.md), [us6-day.md](us6-day.md)
- [polish.md](polish.md): wording, full verification, what was not done
- [review.md](review.md): the S2 code review and its fixes
