# Command contract: 002 First Sale

Envelope, opId replay, `op.status` and status semantics: as in [S1 contracts](../../001-store-foundation/contracts/commands.md) and [architecture §4](../../../docs/architecture.md#4-command-contract). `W` = write (opId, idempotent, audited in the same transaction); `R` = read. Money in centavos, quantities in milli-units, rates in hundredths of a percent.

| Command | Kind | Roles | Payload | Result | Rejection codes | Spec |
|---|---|---|---|---|---|---|
| `product.create` | W | owner, manager | `{ name, sellType, price, piecesPerPack?, piecePrice?, taxClass, scpwdEligible, barcodes[], openingStockMilli? }` | `{ productId }` | `PERMISSION_DENIED`, `VALIDATION`, `BARCODE_TAKEN{productName}` | AC-101–104 |
| `product.update` | W | owner, manager | `{ productId, name?, price?, piecePrice?, taxClass?, scpwdEligible?, active?, addBarcodes?[], removeBarcodes?[], openingStockMilli? }` | `{}` | `PERMISSION_DENIED`, `VALIDATION`, `BARCODE_TAKEN`, `NOT_FOUND`, `OPENING_STOCK_LOCKED` | AC-105, AC-106 |
| `product.list` | R | owner, manager | `{ query?, includeInactive? }` | `[{ productId, name, sellType, price, piecesPerPack, piecePrice, taxClass, scpwdEligible, active, barcodes[], stockMilli }]` | `PERMISSION_DENIED` | US1 |
| `product.lookup` | R | any session | `{ barcode }` or `{ query }` (≥ 2 chars) | `{ products: [same shape, active only] }` (≤ 50) | `VALIDATION` | FR-006, AC-301, AC-302 |
| `shift.current` | R | any session | `{}` | `{ shift: null \| { shiftId, openedBy, openedByName, openedUtc, businessDate, float, mine } }` | – | US2 |
| `shift.open` | W | any session (in own name) | `{ float }` | `{ shiftId }` | `SHIFT_ALREADY_OPEN{name, openedUtc}`, `VALIDATION` | AC-201, AC-202 |
| `shift.close` | W | own shift; owner, manager: any | `{ shiftId, counted }` | `{ float, netCash, expected, counted, variance }` | `PERMISSION_DENIED` (audited), `NOT_FOUND`, `SHIFT_CLOSED` | AC-203, AC-204 |
| `sale.complete` | W | `sale.sell`, only in the actor's open shift | `{ shiftId, lines: [{ productId, unit: piece\|pack\|kg, qtyMilli, unitPrice }], discount?: { kind: senior\|pwd, idNumber, name }, payments: [{ kind: cash, received } \| { kind: gcash\|maya, amount, reference }], confirmed: { net, change } }` | `{ saleId, saleNo, net, change, printJobId }` (no personal data) | `NO_OPEN_SHIFT`, `SHIFT_NOT_YOURS` (audited `permission.denied`), `SHIFT_CHANGED`, `PRICE_CHANGED{lines[]}`, `PRODUCT_INACTIVE{lines[]}`, `TOTAL_CHANGED{net, change}`, `PAYMENT_SHORT`, `VALIDATION`, `DISK_CRITICAL` | US3, FR-020–FR-029 |
| `sale.pendingResult` | R | any session | `{}` | `{ sale: null \| SaleView }`: the oldest unacknowledged sale of the actor (owner and manager: of anyone) | – | FR-029, AC-315 |
| `sale.ackResult` | W | the seller; owner, manager | `{ saleId }` | `{}` | `NOT_FOUND`, `PERMISSION_DENIED` | FR-029 |
| `sale.get` | R | the seller; owner, manager | `{ saleId }` | `SaleView` | `NOT_FOUND`, `PERMISSION_DENIED` | US4 |
| `sale.list` | R | any session (cashier: own sales only) | `{ businessDate, page? }` | `{ sales: [{ saleId, saleNo, completedUtc, net, userName, printState }] , nextPage? }` | – | US4 (reprint picker) |
| `receipt.preview` | R | the seller; owner, manager | `{ saleId, copy: original\|reprint }` | `{ lines[] }` (the text as it would print, at the set width) | `NOT_FOUND`, `PERMISSION_DENIED` | AC-405, FR-032 |
| `print.retry` | W | the seller; owner, manager | `{ jobId }` | `{ state }` | `PRINT_NOT_RETRYABLE{state}` (`printing`, `printed`, `unknown`) | AC-402 |
| `receipt.reprint` | W | own sales (`sale.sell`); any: `receipt.reprintAny` | `{ saleId }` | `{ jobId }` | `NOT_FOUND`, `PERMISSION_DENIED` | AC-404, FR-034 |
| `print.jobs` | R | any session | `{ saleId? }` | `[{ jobId, saleId, saleNo, copy, state, attempts, lastError }]` (open problems first) | – | AC-402, AC-403 |
| `day.summary` | R | owner, manager | `{ businessDate }` | see below | `PERMISSION_DENIED` (audited) | US6, FR-050 |
| `sales.getSettings` | R | any session | `{}` | `{ taxStatus, vatRate, scpwdRate, scpwdVatRemoval, printerKind, printerName, paperWidth }` | – | FR-040 |
| `sales.updateSettings` | W | owner (tax, discount); owner, manager (printer, width) | any subset of the above | `{}` | `PERMISSION_DENIED`, `VALIDATION` | AC-505, FR-032 |

`SaleView` = `{ saleId, saleNo, completedUtc, businessDate, userName, lines[{ name, unit, qtyMilli, unitPrice, gross, vatRemoved, discount, net }], gross, vatRemoved, discount, net, cashReceived, change, ewallets[{ kind, amount, reference }], vatIncluded, vatExemptSales, discountKind?, printState }`. It contains the senior/PWD ID and name **only** in `sale.get` and `sale.pendingResult` (needed to show and reprint the receipt), never in stored results.

`day.summary` result: `{ businessDate, training, count, gross, vatRemoved, discount, net, cashReceived, change, netCash, gcash, maya, vatIncluded, vatExemptSales, shifts: [{ shiftId, userName, openedUtc, closedUtc, float, netCash, expected, counted, variance, continuesPastMidnight }] }`.

## Rules
- `sale.complete` is refused unless the cart totals recomputed by the service equal `confirmed` to the centavo (FR-023). The window computes `confirmed` with the same domain function.
- The window creates the opId when the cashier confirms payment, resends it unchanged until any response arrives, and uses a new one after a rejection (FR-023a).
- After `sale.complete` commits, the print queue is woken. Printing never changes the sale. Print outcomes `failed` and `unknown` are audited (`print.failed`, `print.unknown`) with `{saleNo, jobId, copy, error}`.
- `PERMISSION_DENIED`, `SHIFT_NOT_YOURS` and a cashier closing another person's shift are audited as `permission.denied` (S1 rule).

## Audit codes (added to the S1 list)
`product.created`, `product.updated`, `shift.opened`, `shift.closed`, `sale.completed`, `receipt.reprinted`, `print.failed`, `print.unknown`. Settings changes use S1's `settings.changed`.

## Error codes (added)
`BARCODE_TAKEN`, `OPENING_STOCK_LOCKED`, `SHIFT_ALREADY_OPEN`, `SHIFT_CLOSED`, `NO_OPEN_SHIFT`, `SHIFT_NOT_YOURS`, `SHIFT_CHANGED`, `PRICE_CHANGED`, `PRODUCT_INACTIVE`, `TOTAL_CHANGED`, `PAYMENT_SHORT`, `PRINT_NOT_RETRYABLE`. Each has a plain-language message saying what to do (FR-060).
