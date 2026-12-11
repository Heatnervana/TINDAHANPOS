# Research: 002 First Sale (Phase 0)

Each item: decision, rationale, alternatives. Inputs: [spec.md](spec.md), [ADR-0002](../../docs/adr/0002-money-and-quantity.md), [architecture](../../docs/architecture.md), the S1 code and [S1 research](../001-store-foundation/research.md). There were no NEEDS CLARIFICATION items left in the spec. Choices with no owner answer are its Open Decisions.

## R-201 Money arithmetic
- **Decision**: `packages/domain/src/money.ts` is the only place that divides money:
  - `mulDivRound(a, b, c)`: round half away from zero of a × b ÷ c, computed with `BigInt` and asserted `Number.isSafeInteger`.
  - `lineGross(priceCentavos, qtyMilli)` = mulDivRound(price, qty, 1000).
  - `percentOf(amount, rateHundredths)` = mulDivRound(amount, rate, 10000).
  - `vatExclusive(a, vatHundredths)` = mulDivRound(a, 10000, 10000 + vat), and `vat(a) = a − vatExclusive(a)`.
  - `formatPeso(centavos)` gives `₱1,234.50`, and a raw-printer variant gives `P1,234.50` (R-204).
  - Rates are integers in hundredths of a percent (20.00% = 2000).
  - The existing ESLint rule `tindahanpos/no-money-division` (S1 T007) covers the other packages.
- **Tests**:
  - table tests for every spec example (AC-502, AC-503, AC-508…AC-510, AC-317);
  - halves, negatives, bounds;
  - generated cases from a seeded PRNG, checking sum preservation and the identity gross − VAT removed − discount = net.
- **Alternatives**: fast-check, as ADR-0002 suggests. Not used: it is a new dependency, and installing one needs the owner's approval. The seeded generator gives the same coverage without it, and can be swapped for fast-check later.

## R-202 Schema migration 0004 and the audit event list
- **Decision**: one forward-only migration, `0004_first_sale.sql`:
  - New tables, all `STRICT`: `sales_settings` (single row), `product`, `barcode`, `stock_movement`, `shift`, `sale_series`, `sale`, `sale_line`, `sale_payment`, `sale_discount`, `print_job`, `till_result`.
  - Append-only triggers on `stock_movement`, `sale`, `sale_line`, `sale_payment` and `sale_discount`.
  - **`audit_entry` is rebuilt** so its `event` CHECK list gains the S2 codes. The rows are copied verbatim and the hash does not depend on rowid. The indexes and triggers are recreated, including 0003's `audit_head` triggers.
  - The migration runs inside S1's one-transaction upgrade, after the verified pre-migration snapshot. The upgrade then checks the chain (`verifyChain`) before it commits.
- **Rationale**: SQLite cannot alter a CHECK constraint. Rebuilding is the documented way, and S1's upgrade machinery (snapshot, one transaction, chain check, crash harness) exists for exactly this.
- **Alternatives**:
  - `PRAGMA writable_schema` to edit the CHECK text: fragile and unsupported.
  - Dropping the CHECK and validating events only in code: weakens a database-level guard.
  - A separate S2 audit table: splits the chain.

## R-203 Sale completion
- **Decision**: one write command, `sale.complete`, that does the whole sale.
  - Payload: shift ID, lines (product, unit, quantity, the unit price seen), discount, payments, and the confirmed total and change.
  - In the transaction, the handler:
    1. checks the shift (open, belongs to the actor);
    2. loads the products;
    3. merges identical lines;
    4. calls `priceSale` (domain);
    5. compares the result with the confirmed figures;
    6. takes the next number (`UPDATE sale_series SET next_no = next_no + 1 … RETURNING`);
    7. inserts the sale, lines, payments, discount, stock movements, print job and `till_result`;
    8. audits `sale.completed`.

    The bus stores the result.
  - The number is gap-free because the counter moves only in a transaction that commits.
  - The stored result holds the sale number and totals, and **not** the customer's ID or name, so a replay returns no personal data.
- **Rationale**: it matches the S1 bus (validate → authorize → one IMMEDIATE transaction → audit → operation_result) and constitution IV.
- **Alternatives**: a server-side cart with a command per line. That adds a lot of state and many writes per sale, and the spec does not need it: the cart is client state until completion.

## R-204 Printing
- **Decision**: a print queue in the service (`jobs/print.ts`):
  - `sale.complete` registers an `onCommit` callback that wakes the queue.
  - The queue claims one job at a time: `UPDATE print_job SET state='printing' WHERE job_id=? AND state IN ('pending','failed')` must change exactly 1 row, committed in its own transaction.
  - It then renders the receipt from the saved sale (`renderReceipt`, domain) and sends it to the printer adapter. Finally it records `printed`, `failed` or `unknown`, with an attempt count and the error.
  - At start, jobs in `printing` become `unknown`.
  - There are 2 adapters behind one interface `{ print(bytes): Promise<'printed' | {failed} | {unknown}> }`:
    - **Preview** (default): writes `receipts/<YYYY-MM-DD>/<saleNo>-<copy>.txt` under the data folder (partial file → fsync → rename) and returns `printed`. The window shows the same text. Files older than 30 days are deleted at start.
    - **Windows printer**: runs `powershell.exe -NoProfile -NonInteractive` with a fixed script. The script uses Add-Type to P/Invoke `winspool.drv` (OpenPrinter, StartDocPrinter, WritePrinter, EndDocPrinter) and sends the bytes as RAW. Exit code 2 means OpenPrinter or StartDoc failed (`failed`, nothing sent). Any later error or a timeout means `unknown`. The bytes are plain ESC/POS: ESC @ (init), the text in CP437, and GS V (cut). The ₱ sign is printed as "P", because the ₱ glyph needs device testing (SPK-08).
- **Rationale**:
  - The claim makes double printing impossible even with a cashier retry racing the queue.
  - Using Windows' own spooler through PowerShell needs no native module and no new dependency.
  - The adapter boundary is where device qualification (S4) plugs in.
- **Alternatives**:
  - node-printer and similar native modules: rebuilds and an ABI risk with Electron.
  - Electron's `webContents.print`: not raw, needs a driver, and gives no reliable outcome.
  - Printing in the main process: printing belongs with the jobs in the service (architecture §6.1).

## R-205 Scanner and till input
- **Decision**: the till has one "Scan or search" field that keeps focus. A dialog takes focus while it is open and gives it back when it closes. When Enter is pressed:
  - an exact barcode match adds the item (AC-301);
  - otherwise, if the text is at least 2 characters, the name search results are shown and picked with the arrow keys and Enter;
  - a code that is not found shows AC-302's message.

  While a dialog is open, the scan field does not exist in the focus order. A barcode typed into a numeric field is refused by the field's validation, because it is longer than any allowed amount or is not a number in range, so it never becomes a cash amount.
- **Rationale**: an HID wedge is just fast typing plus Enter, so one focused field handles a scan and typed input the same way, with no timing heuristics.
- **Alternatives**: global key capture with inter-key timing. It is fragile on slow PCs and breaks screen readers.

## R-206 Showing a saved sale after a crash (FR-029)
- **Decision**: `sale.complete` inserts `till_result(sale_id, user_id, acked_utc NULL)` in its transaction. The window sends `sale.ackResult {saleId}` once it has shown the result. After a restart, unlock or reconnect, before a new cart starts, the till calls `sale.pendingResult`. It returns the signed-in person's oldest unacknowledged sale (managers and the owner may acknowledge another person's), shows it, and offers reprint.
- **Rationale**: the marker commits atomically with the sale, so it exists exactly when the sale does. If no sale was saved, there is no marker, and an empty till is correct.
- **Alternatives**: a marker written before sending, in the window's local storage or a separate command. It adds a write per sale and still cannot tell "sent" from "saved".

## R-207 Day summary
- **Decision**: `day.summary {businessDate}` (R) runs SQL sums over the stored per-sale totals: `sale.business_date` = the Manila date at completion, stored as `YYYY-MM-DD`, indexed. The shift section lists shifts whose `business_date` is that date, and computes their net cash over all their sales. It never recomputes amounts from lines.
- **Rationale**: FR-050 and AC-601 (sums of stored values); fast with an index.

## R-208 Cart state
- **Decision**: the cart is React state in the till, held by the session's window.
  - Locking keeps the screen mounted (S1 lock overlay), so the cart survives the idle lock.
  - A switch-user unlock replaces the session, and the till drops the cart.
  - It is not saved across a crash (OD-204).

## R-209 Training store
- **Decision**: nothing extra. The training store is its own database (S1), with its own catalog, shifts, series and settings. The receipt header says TRAINING when `store_meta.kind = 'training'`. The day summary and the receipt say so too.

## R-210 Permissions
- **Decision**: the domain matrix gains these permissions:
  - `catalog.manage` (owner, manager);
  - `sale.sell` (all roles);
  - `shift.closeAny` (owner, manager);
  - `receipt.reprintAny` (owner, manager);
  - `day.summary` (owner, manager);
  - `settings.sales` (owner);
  - `printer.configure` (owner, manager).

  Own-shift and own-receipt rules are checked in the handlers. None of them is overridable in S2. The permissions matrix test (S1 T040) gains the S2 rows.

## R-211 Product search
- **Decision**:
  - Barcode lookup uses a unique index.
  - Name search runs `name LIKE '%' || ? || '%' ESCAPE '\'` (case-insensitive for ASCII) over active products, LIMIT 50, ordered by name. That covers 5,000 rows comfortably within SC-002.
  - A normalized `search_name` column holds a lower-cased name for non-ASCII matches such as "ñ".
- **Alternatives**: FTS5. Unnecessary at this size.

## R-212 Concurrency
- **Decision**: one service process. better-sqlite3 is synchronous and every write runs in an IMMEDIATE transaction, so commands from two windows are serialized. The partial unique index `shift(register_id) WHERE closed_utc IS NULL` keeps one open shift even under a race. The handlers recheck the shift inside the transaction.

## R-213 Wording check (FR-035, SC-007)
- **Decision**: `packages/domain/src/receipt-wording.ts` exports the allowlist and denylist regexes. Two tests use them:
  - a domain test over every receipt variant (2 widths × original/reprint × training × senior/PWD × VAT store);
  - a desktop test that reads every `.tsx`/`.ts` file under the renderer and checks the string literals.

## R-214 Fault tests
- **Decision**: extend `tools/fault` with 2 tests:
  - `sale.fault.ts`: a child that completes sales in a loop is killed at random points and at fixed points (after the number UPDATE, after the lines, before COMMIT, after COMMIT before reply). After each kill, every sale is complete or absent; the stock and shift sums match the sales; the series has no gap; a retry with the same opId returns the stored result.
  - `print.fault.ts`: a kill while a job is `printing` leaves it `unknown` after start, and it never prints as an original again.

  Counts follow SC-004. The harness pattern is S1's.
