# Evidence: US2 shift (T016–T019)

Date: 2026-12-11 · Dev PC · Synthetic data only.

## What exists
- `packages/service/src/commands/shift.ts`: `shift.current`, `shift.open` (`SHIFT_ALREADY_OPEN` names who and since when), `shift.close`: counted, expected (float + net cash of the shift's sales), variance and the closed state in one transaction (FR-011). A cashier closes only their own shift; another person's needs `shift.closeAny` (refused and audited otherwise).
- Window: `features/shift/ShiftPanel.tsx`: open with a float; close as a blind count (the count first, expected and variance after saving). The till asks to open a shift when there is none, and names whose shift is open otherwise.

## Checks
| Check | Result |
|---|---|
| `service/test/shift.test.ts` (T016) | red 7/7 first, then **7 passed** |
| `service/test/permissions.s2.matrix.test.ts` | close own / close another's rows pass for all roles |
| e2e `s2-first-sale.spec.ts` (T019) | **passed**: open with ₱1,000.00; after a sale with ₱149.00 net cash, a blind count of ₱1,149.00 shows expected ₱1,149.00 and difference ₱0.00 |

Not done in the e2e: the ₱990.00 / −₱10.00 example and a cashier refused on the owner's shift (both in the service tests).
