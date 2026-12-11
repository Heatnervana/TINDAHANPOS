# Evidence: US6 day summary (T039–T042)

Date: 2026-12-11 · Dev PC · Synthetic data only.

## What exists
- `packages/service/src/commands/day-summary.ts`: sums of stored per-sale values for the Manila business date; GCash and Maya from the payments; shifts listed on their opening date with net cash of the whole shift, expected, counted, variance, and "continues past midnight" when their sales span dates. Managers and the owner only.
- Window: `features/day/DaySummaryScreen.tsx` (date, default today in Manila; TRAINING marker; shift table), nav entry "Day summary".

## Checks
| Check | Result |
|---|---|
| `service/test/day-summary.test.ts` (T039) | red 3/3 first, then **3 passed**: AC-601 sums and identities; AC-602/AC-605 midnight split (23:58, 23:59:59, 00:00:00) with the shift on its opening date; AC-603 cashier refused and audited |
| e2e `s2-first-sale.spec.ts` (T042) | **passed**: 1 sale, net ₱249.00, net cash ₱149.00, GCash ₱100.00 |

Not done: AC-604 (training store summary) in a test.

## T049 change (owner decision 2026-12-11)
"Continues past midnight" now also marks a shift that was still open after midnight of its opening date (closed later, or still open), even with no sale on the later date. `day-summary.test.ts`: the new test was **red** (`expected false to be true`), then **6 passed**. One run of the unchanged VAT-rows test took 95 s and failed under machine load; it passed on the next run (19 s for the file).
