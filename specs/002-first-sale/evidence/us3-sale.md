# Evidence: US3 sale (T020–T026)

Date: 2026-12-11 · Dev PC · Synthetic data only.

## What exists
- `packages/service/src/commands/sale.ts`:
  - `sale.complete`: the shift must be open, the actor's, and the one the till showed (`NO_OPEN_SHIFT`, `SHIFT_NOT_YOURS` audited as `permission.denied`, `SHIFT_CHANGED`). Products must exist and be on (`PRODUCT_INACTIVE`), prices must equal the catalog (`PRICE_CHANGED` with the current prices). Amounts are recomputed with `priceSale`; the confirmed net and change must match (`TOTAL_CHANGED`); payments with `settlePayments` (`PAYMENT_SHORT`).
  - In the bus's one transaction: the next number (`UPDATE sale_series … RETURNING`), the sale with its header and settings snapshot, lines, one stock movement per line, payments, the discount record, the original print job (pending), the "not yet shown" marker, the `sale.completed` audit entry (no personal data) and the stored result. The print queue is woken after the commit.
  - `sale.pendingResult`, `sale.ackResult` (FR-029), `sale.get`, `sale.list` (cashiers see their own sales only).
- Window: `features/till/` — `cart.ts` (pure; merges identical lines, weighed lines never merge, pack ↔ piece), `ScanField.tsx` (scans are queued in order, so a fast second scan is never lost), `CartTable.tsx` (negative-stock warning in text), `WeightDialog.tsx`, `PaymentDialog.tsx` (cash, GCash/Maya with reference, change shown before confirming), `SaleResult.tsx`, `TillScreen.tsx` (one opId per completion until any answer, FR-023a; pending result checked on mount and unlock). F9 pays, F8 opens the discount. The till is the home page for anyone with `sale.sell`.

## Checks
| Check | Result |
|---|---|
| `service/test/sale.test.ts` (T020) | red 12/12 first, then **12 passed** |
| `desktop …/till/cart.test.ts` (T022) | red (module missing) first, then **7 passed** |
| Fault `tools/fault/sale.fault.ts` (T021) | **passed**: 20 kills at each of 5 points (number taken, first line, print job, stored result, after COMMIT) = 100 kills, plus 20 at random moments. After each: the sale is whole or absent, numbers 1..N without a gap, stock = opening − sold, cash payments = the sales' cash, at most one original per sale; the restarted client's same-opId retry gives exactly one sale (no. 2) and the original prints once. 1,000 repeats of one completion make one sale, one number, one movement and one job |
| e2e `s2-first-sale.spec.ts` (T026) | **passed**: two scans of one barcode make one line of 2; a name search; a weight of 0.750 kg; total ₱249.00; an unknown code keeps the cart; GCash ₱100.00 + cash ₱200.00 → change ₱51.00; "Sale 000001 was completed" |

Found and fixed by the e2e: a second scan sent while the first lookup was running was dropped. Scans are now queued.

A process kill is not a power cut: SC-004's 100 power cuts are the ENV-A VM run, still open.
