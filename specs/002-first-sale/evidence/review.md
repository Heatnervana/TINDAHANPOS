# Evidence: S2 code review (T046)

Date: 2026-12-11 · Dev PC · Synthetic data only.

## How
One workflow (`s2-code-review`, 8 agents). Four read-only reviewers each looked at the uncommitted S2 code through one lens: money and the sale transaction; printing; permissions, privacy and catalog; the renderer. A separate skeptic per lens then tried to refute each finding against the code, the contracts and the spec. 15 findings: **11 confirmed** (9 distinct problems; two were found by two lenses), **4 rejected**. Every confirmed problem was fixed, and so was one of the rejected ones (S2-R3 below).

The earlier spec review (`review-s2-spec`, before the plan) found 14 spec defects and confirmed 12. They were written into spec.md before planning (gross − VAT removed − discount = net, cash received/applied/change, the `printing` state, the refused-retry opId rule, and others).

## Confirmed and fixed
| ID | Sev. | Finding | Fix | Test (first run red unless noted) |
|---|---|---|---|---|
| S2-P1 | high | The print queue spun without yielding when claiming a job threw (disk error, read-only store). The same pending job was picked again in a microtask loop and the service hung. | `printOne` reports a failed pass; the loop stops and backs off for 5 s (`setTimeout`, unref'd, cleared on stop) and yields a turn between jobs. | `print.test.ts` "does not spin": red with **1,001 claims** before a 20 ms timer ran; green with < 5, and the job prints once the store recovers |
| S2-U1 | high | A sale whose answer was lost (timeout, service restart) could be completed again under a new opId: the cart and payment stayed editable, and any change made a new request. | After a retryable answer the till shows "No answer about this sale yet" with only **Check again**, which resends the identical request (same opId: a saved sale comes back, an unsaved one is saved once). The cart is read-only and scanning holds while paying or saving. The decision is in `features/till/completion.ts`. | `completion.test.ts` (red: module missing), 4 tests |
| S2-U2 | medium | Reprint (and product on/off) after a retryable failure used a new opId, so a second REPRINT copy printed. | The per-sale `Intent` is kept until a final answer. | Reviewed in code; no automated test (no React test library in this repo) |
| S2-U3 | medium | "Clear the cart" emptied a full cart with no confirmation (AC-305). | An inline confirm with **Keep the cart** focused by default. | e2e `s2-first-sale.spec.ts` (added after the fix) |
| S2-M1 | medium | A ₱0.00 sale (100% senior/PWD rate) could never be completed: the dialog always sent a cash payment of 0, which the domain refuses. | No payment is sent for a ₱0.00 sale; payment building moved to `features/till/payments.ts`. | `payments.test.ts` (red: module missing), 2 tests |
| S2-M2 | medium | After PRICE_CHANGED the cart could hold identical unmerged lines, so rows showed other lines' amounts. (The renderer skeptic rejected it as unreachable on one window, because a price change unmounts the till. The money skeptic confirmed it. Fixed because it is cheap.) | `repriceLines` takes the new prices, merges lines that became the same, and remembers the price. | `cart.test.ts`, 2 tests (red: function missing) |
| S2-M3 | low | The service merged lines before checking them, so two half pieces passed as one piece (FR-003a), and refusal fields named the merged index. | Each sent line is checked first with its own index; merged lines are checked for their totals. | `sale-pricing.test.ts` (red: the sale was accepted) |
| S2-R1 | low/medium | Preview receipt files (which can hold a senior/PWD ID and name) outlived 30 days: a reset or deleted training store left its receipts folder forever, and a till left running never cleaned. | `training.reset`/`delete` remove `receipts/<storeId>`; start removes receipt folders of stores that no longer exist (`removeOrphanReceipts`); the runtime's tick cleans every 6 h. | `training.test.ts` 2 assertions and `print.test.ts` 2 tests (red: 4 failed) |
| S2-U4 | low | Queued scans kept resolving while a dialog was open or a sale was saving: a second weighed scan replaced the first (the first was lost), and the weight dialog kept the old typed weight. | The scan field holds its queue while the till is not taking scans (`onPick` returns false for a weighed product); the weight dialog has a key per product. | Reviewed in code; covered indirectly by the e2e weighed scan |

Also changed while fixing (no finding): the remaining money text built with floating point in the renderer (`(c / 100).toFixed(2)` in ProductForm, PaymentDialog, SalesSettings and the money-input message, and `Math.ceil(net / 10000)` for quick cash) now uses `formatAmount`, `formatPeso`, and the new integer helpers `formatRate` and `roundUpTo` (`money.test.ts`, red first).

## Rejected (by the skeptics), with what was done
| Finding | Why rejected | Done |
|---|---|---|
| "Continues past midnight" counts sale dates, not clock time | FR-050 defines it that way ("a shift with sales on more than one date"). | Nothing. A spec question for the owner: should a shift that only *opened* before midnight be marked too? |
| Day summary hides the VAT rows by today's setting | A spec gap, not a violation. | **Fixed anyway** (S2-R3): VAT rows show when the day's stored VAT figures are non-zero, so the shown figures add up. `day-summary.test.ts` (red first). |
| Failures before any byte is sent are recorded as `unknown` | `unknown` is the cautious outcome FR-030 allows; it never duplicates an original. | Nothing. Revisit with real devices (UD-08). |
| PRICE_CHANGED (renderer lens duplicate) | Unreachable on one window in R1. | Fixed through S2-M2. |

## Other changes in this pass
- `vitest.config.ts`: the service project's test timeout is 20 s (was 5 s). Under a full parallel run, tests that build stores and hash passwords took 6–10 s and timed out without a defect (open item 6 in the S1 handoff).
- `packages/service/tsconfig.json` includes `perf/`, for the T044 timing run.
