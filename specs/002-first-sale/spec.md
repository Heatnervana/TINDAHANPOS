# Feature Specification: First Sale

**Feature Branch**: `002-first-sale`

**Created**: 2026-12-11

**Status**: **Accepted by the owner as the S2 baseline on 2026-12-11**, after the prototype was built (it was written and built first under "just continue until we have a prototype"). Later changes go through change control. The fiscal parts stay configurable and **unvalidated** (UD-02 deferred: "build first"); acceptance is not a fiscal review.

**Input**: User description: "Slice S2 "First sale" of TindahanPOS (builds on spec 001-store-foundation, which is done in the dev build). A cashier sells from a minimal catalog on one Windows PC, offline. Scope: minimal catalog (products with name, optional barcode(s), tax-inclusive shelf price in centavos, sell unit; owner/manager add and edit products; no CSV import yet); barcode scan as HID keyboard wedge with Enter, plus search by name; pack→piece units ("tingi": a pack product can also be sold as pieces with its own piece price; stock is kept in pieces); weighed goods with decimal quantity entry (kg, 3 decimals, integer milli-units); shift open with a cash float and close with a counted cash amount, expected cash and variance; cart with add, change quantity, remove line, clear; cash tender with change; recorded e-wallet tender (GCash or Maya plus a reference number, recorded only, no payment-provider integration); senior citizen / PWD discount as configurable and explicitly unvalidated rules (rate and VAT-exemption flags are settings, not hard-coded law; every screen and receipt that shows it must not claim legal compliance), with the customer's ID number and name captured; atomic, idempotent sale commit (sale, lines, tenders, stock movements, cash effect, document number, print job, audit entry and operation result in one local transaction, client opId); stock movement per line (negative stock allowed with a warning, per PD-06); durable print job created in the same transaction and printed after commit, with a print failure never undoing or duplicating the sale; receipt text (80 mm and 58 mm widths) marked as not an official receipt/invoice while fiscal rules are unvalidated (UD-01/UD-02 deferred by the owner, "build first"); reprint of a past receipt marked REPRINT and audited; basic day summary (sales count, gross, discounts, tender totals, by business day in Asia/Manila). Out of scope: void/return/refund (S3), receiving/counts (S3), held carts, customer credit, reports beyond the day summary, real printer qualification (no devices yet: a file/preview printer and the Windows spooler path behind one interface), LAN. Permissions: cashier sells, opens own shift, prints and reprints own receipts; manager/owner manage products, close any shift, see the day summary; price override and discount over limit are not in S2. Fiscal parts stay configurable and unvalidated; never claim BIR compliance."

**IDs**: AC, FR and SC numbers are local to this spec. Outside it, cite them as S2/AC-301 (spec 001's are S1/AC-301).

**Governing artifacts**: [constitution v1.0.0](../../.specify/memory/constitution.md) · [product plan § S2](../../docs/product-plan.md) · [architecture](../../docs/architecture.md) · [ADR-0002 money and quantity](../../docs/adr/0002-money-and-quantity.md) · [spec 001 store foundation](../001-store-foundation/spec.md) (accounts, sessions, overrides, audit, backup, training store)

## Scope

**In scope**: a minimal catalog kept by the owner or a manager (products, barcodes, prices, units, opening stock); selling packs as pieces ("tingi"); weighed goods; scanning and name search at the till; shifts with an opening float and a counted close; the cart; cash and recorded e-wallet payment; a senior citizen / PWD discount with configurable rules; one-transaction, retry-safe sale commit with stock and cash effects; receipts printed after the commit, to a preview/file printer or a Windows printer; reprint; the day summary; store tax settings (configurable, unvalidated).

**Out of scope (later slices)**: voids, returns and refunds (S3); receiving, stock adjustments and counts after opening stock (S3); held/parked carts; customer credit ("listahan", UD-04); price override and discretionary discounts (S3, need manager override); the 5% basic-necessities discount and the solo-parent discount (FIS-18, FIS-19: after fiscal review); BIR invoice format, serial and grand-total rules (FIS-01…FIS-09: after fiscal review); cash drawer kick and printer status (S4, devices not chosen, UD-08); CSV import/export of products (S3/S4); reports other than the day summary (S4); LAN (S6).

**Dependencies**: spec 001 (accounts, roles, sessions, the command bus, opId replay, audit chain, the training store, backup). The fiscal research (`docs/research/ph-fiscal-research.md`) is an **input only**: its values are used as editable defaults and are not requirements until a qualified review (REL-15 gates the pilot, not development).

## Actors

- **Cashier**: opens their own shift, sells, takes payment, prints and reprints their own receipts, closes their own shift.
- **Manager**: everything a cashier does, plus products, closing any shift and the day summary.
- **Owner**: everything a manager does, plus store tax and receipt settings.
- **Customer**: present at the till; a senior citizen or person with disability shows an ID for the discount.
- **System**: background printing after commit, start-up recovery of print jobs.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Keep a minimal catalog (Priority: P1)

The owner or a manager adds the products the store sells: a name, one or more barcodes (optional), the shelf price including any tax, and how it is sold. A product is sold either by the **piece**, as a **pack that can also be sold as pieces** (for example a pack of 20 cigarettes at ₱180 that sells as single sticks at ₱10), or **by weight** in kilograms (for example rice at ₱52.00/kg). They can enter the opening stock once. They can change a price or a name later, and turn a product off; past sales keep what they recorded.

**Why this priority**: there is nothing to sell without it.

**Independent Test**: add a piece product, a pack product with pieces, and a weighed product; find each by barcode and by name; change a price; turn one off. Fully testable without a shift or a sale.

**Acceptance Scenarios**:

1. **AC-101** **Given** an owner or manager, **When** they add a product with a name, a sell type, a price of at least ₱0.01 and optional barcodes, **Then** it can be found by each barcode and by any part of its name, and the change is audited (`product.created`).
2. **AC-102** **Given** a barcode already on another product (active or not), **When** it is added to a product, **Then** it is refused, naming the product that has it.
3. **AC-103** **Given** a pack product with N pieces per pack (2 to 1000) and a piece price, **When** stock is shown, **Then** it is counted in pieces and shown as packs and pieces (for example 3 packs + 7 pcs).
4. **AC-104** **Given** a product with an opening stock, **When** it is saved, **Then** one opening stock movement is recorded; opening stock can be set only while the product has no other movement. It is entered as whole pieces (piece products), as packs plus pieces (pack products, stored as pieces) or as kg with up to 3 decimals (weighed products).
5. **AC-105** **Given** a price or name change, **When** it is saved, **Then** later sales use the new value, earlier sales and receipts are unchanged, and the change is audited with the old and new values (`product.updated`).
6. **AC-106** **Given** a product is turned off, **When** its barcode is scanned or its name searched at the till, **Then** it is not offered; turning it back on restores it.
7. **AC-107** **Given** a cashier, **When** they try to add or change a product, **Then** it is refused in the service and audited (`permission.denied`).

---

### User Story 2 - Open and close a shift (Priority: P1)

A cashier starts work by opening a shift on the register with the cash float in the drawer. Selling needs an open shift, and only the person who opened it sells in it. At the end, they count the cash and enter the total; only then are the expected cash and the difference (variance) shown. A manager or the owner can close anyone's shift, for example when the cashier went home without closing.

**Why this priority**: every sale belongs to a shift, and the cash effect of a sale is measured against it.

**Independent Test**: open a shift with ₱1,000.00, close it with a count of ₱1,000.00 (variance ₱0.00) and with a count of ₱990.00 (variance −₱10.00). Testable before any sale.

**Acceptance Scenarios**:

1. **AC-201** **Given** no open shift on the register, **When** a signed-in person opens one with a float of ₱0.00 or more, **Then** the shift is open in their name, the till is available, and it is audited (`shift.opened`).
2. **AC-202** **Given** an open shift on the register, **When** anyone tries to open another, **Then** it is refused, naming who has the open shift and since when.
3. **AC-203** **Given** an open shift, **When** its cashier (or a manager or the owner) closes it with a counted cash amount, **Then** the expected cash (float + net cash of its sales) and the variance (counted − expected) are shown after the count is entered, the shift is closed, and it is audited (`shift.closed`) with float, expected, counted and variance.
4. **AC-204** **Given** a cashier, **When** they try to close another person's shift, **Then** it is refused and audited.
5. **AC-205** **Given** no open shift, **When** anyone tries to complete a sale, **Then** it is refused with a message that says to open a shift first; after a shift is opened, completing the same cart succeeds (the earlier refusal is not replayed, FR-023a).
6. **AC-206** **Given** a closed shift, **When** anyone looks at it, **Then** its figures cannot be changed.
7. **AC-207** **Given** cashier A's open shift and manager B signed in by switching user, **When** B completes a sale, **Then** it is refused (`SHIFT_NOT_YOURS`) naming A, nothing is saved, and the refusal is audited (`permission.denied`).

---

### User Story 3 - Sell for cash or a recorded e-wallet payment (Priority: P1)

The cashier scans items or searches by name; each adds a line to the cart. They can change a line's quantity, choose pack or piece for pack products, type a weight for weighed goods, remove a line or clear the cart. The total due is always visible. They take cash and the change is shown, or they record a GCash or Maya payment with its reference number, or a mix of the two. On completion the sale is saved in one step, the receipt prints, and the till is ready for the next customer. A double press, a retry after a timeout or a crash in the middle never creates two sales.

**Why this priority**: this is the product.

**Independent Test**: with an open shift and the catalog of US1, sell 2 piece items, 3 pieces from a pack and 0.750 kg of a weighed item for cash; then sell 1 item paid by GCash; check totals, change, stock and shift cash. No printer is needed (preview printer).

**Acceptance Scenarios**:

1. **AC-301** **Given** an open shift, **When** a barcode is scanned (keyboard input ending with Enter) on the till, or a product is picked from a name search, **Then** for a piece product 1 piece is added; for a pack product 1 pack is added (the cashier may switch the line to piece, AC-303); in both cases an identical line (same product, unit and unit price) goes up by 1 instead of a new line being made (FR-021). For a weighed product the weight prompt of AC-304 opens and a confirmed weight always makes a new line. The line shows its amount and the total updates.
2. **AC-302** **Given** an unknown barcode, **When** it is scanned, **Then** nothing is added and the cashier sees "No product has barcode …", with the cart unchanged.
3. **AC-303** **Given** a pack product, **When** the cashier chooses "piece" for a line, **Then** the line uses the piece price and removes pieces from stock; "pack" uses the pack price and removes N pieces per pack.
4. **AC-304** **Given** a weighed product, **When** it is added, **Then** the cashier is asked for the weight in kg with up to 3 decimals, and the line gross is price × weight rounded half away from zero to the centavo (ADR-0002). A weight whose line gross rounds to ₱0.00 is refused before payment.
5. **AC-305** **Given** a cart, **When** the cashier changes a quantity, removes a line or clears the cart, **Then** the total updates at once; clearing a non-empty cart asks for confirmation.
6. **AC-306** **Given** a total due, **When** the cashier enters cash received of at least the amount still due after e-wallet payments, **Then** the change is shown and the sale can be completed; change comes only from cash.
7. **AC-307** **Given** a total due, **When** the cashier records an e-wallet payment (GCash or Maya), **Then** a reference number of 6 to 30 letters or digits is required, the e-wallet payments together can be at most the total, and the rest can be paid in cash.
8. **AC-308** **Given** a complete payment, **When** the sale is completed, **Then** the sale, its lines, payments, stock movements, cash effect, sale number, print job, audit entry and stored result are saved together or not at all, and the sale number is the next in a gap-free series for the register.
9. **AC-309** **Given** a completed sale, **When** the same completion is sent again (double press, retry, or the restart check of FR-029), **Then** the first result is returned and nothing is recorded twice: no second sale, number, stock movement, cash effect or print job.
10. **AC-310** **Given** a line that would take stock below zero, **When** the sale is completed, **Then** it is allowed, the cashier saw a warning on that line before paying, and the stock shows the negative quantity flagged.
11. **AC-311** **Given** the price of a product in the cart was changed since it was added, **When** the sale is completed, **Then** it is refused (`PRICE_CHANGED`), the cart shows the new price, and the cashier confirms again; the second confirmation carries a new opId and completes once, and resending the first opId still returns `PRICE_CHANGED` and records no sale.
12. **AC-312** **Given** a cart with the senior/PWD discount applied and its total shown, **When** the discount rate or a line's eligibility is changed before completion, **Then** completion is refused (`TOTAL_CHANGED`), nothing is saved, and the till shows the new total and change for the cashier to confirm again.
13. **AC-313** **Given** a rejected completion (`NO_OPEN_SHIFT`, `SHIFT_NOT_YOURS`, `SHIFT_CHANGED`, `PRICE_CHANGED`, `TOTAL_CHANGED`, `PRODUCT_INACTIVE`, disk critical), **When** the cashier sees the message, **Then** the cart is still there, unchanged except for lines the message names; after the cause is fixed, Complete sends a new opId and completes the sale once.
14. **AC-314** **Given** the PC loses power during completion, **When** the application starts again, **Then** the sale either exists completely or not at all, and the stock and shift cash agree with the saved sales.
15. **AC-315** **Given** the application or PC stops after Complete was sent but before the till showed the result, **When** the application starts and the same person signs in, **Then** if the sale was saved, the till shows it (number, total, change, print state) before a new sale can start; if it was not saved, the till starts empty. It never shows an empty till while a saved sale's result is unshown.
16. **AC-316** **Given** the training store, **When** sales are made, **Then** they are saved only in the training store and every receipt says TRAINING.
17. **AC-317** **Given** a total of ₱380.00, **When** the cashier records GCash ₱100.00 (reference 1234567890) and cash received ₱500.00, in either order, **Then** the change is ₱220.00, the cash applied is ₱280.00, 100.00 + 500.00 − 220.00 = 380.00, and the day summary counts net cash ₱280.00 and GCash ₱100.00 for this sale.

---

### User Story 4 - Receipts, printing and reprint (Priority: P1)

After each sale a receipt prints with the store's name and address, the sale number, date and time (Manila), cashier, lines, total, payments, change, and any discount. Because the fiscal rules are not validated, every receipt says plainly that it is **not an official receipt or invoice**. Printing happens only after the sale is saved: a printer that is off or out of paper never undoes the sale and never makes a second one. The cashier can print it again later; every copy after the first says REPRINT.

**Why this priority**: customers expect a receipt; a print problem must never cost a sale or duplicate one.

**Independent Test**: with the preview printer, complete a sale and see the receipt text at 80 mm and 58 mm; make printing fail and see the sale kept and the retry; reprint a past sale.

**Acceptance Scenarios**:

1. **AC-401** **Given** a completed sale, **When** it is saved, **Then** a print job for it was saved in the same step, and printing starts only after that.
2. **AC-402** **Given** the printer refuses the job before taking any data, **When** printing fails, **Then** the sale stays completed, the cashier sees that the receipt did not print and can retry (the retry prints the original) or move on; the job stays listed as not printed.
3. **AC-403** **Given** a job whose outcome is unknown (the application stopped while printing, or an error after the printer took data), **When** the application starts again, **Then** the job is listed as "may not have printed", it is never printed again on its own, and any copy made from it is a reprint marked REPRINT.
4. **AC-404** **Given** a past sale of the cashier's own (or any sale, for a manager or owner), **When** they reprint it, **Then** the copy shows REPRINT and the reprint time, the amounts and header are those saved with the sale, and it is audited (`receipt.reprinted`).
5. **AC-405** **Given** the receipt width setting (58 mm or 80 mm), **When** a receipt is produced, **Then** no line is wider than the paper (32 or 48 characters) and long product names wrap.
6. **AC-406** **Given** any receipt, **When** it is produced, **Then** it carries the line "THIS IS NOT AN OFFICIAL RECEIPT OR INVOICE", and after that line is removed no FR-035 denylist pattern matches.
7. **AC-407** **Given** a print job, **When** the application is killed after the job is marked printing and before it is marked printed, **Then** on restart the job is "may not have printed", the queue does not print it again, and the next copy says REPRINT; a fault test of N such kills finds no sale with two copies not marked REPRINT.

---

### User Story 5 - Senior citizen / PWD discount (Priority: P2)

A senior citizen or a person with disability shows their ID. The cashier turns on the discount for the sale and types the ID number and the name. The discount applies to the eligible products in the cart using the store's discount settings. The settings and every place the discount appears say that the rules are **not yet validated**.

**Why this priority**: a grocery meets these customers daily (UD-07, confirmed), but the store can trade for a day without it.

**Independent Test**: with the default settings, in a VAT store and in a non-VAT store, apply the discount to a cart with one eligible and one ineligible product and check each amount; then change the rate setting and check again.

**Acceptance Scenarios**:

1. **AC-501** **Given** a cart, **When** the cashier applies the senior/PWD discount, **Then** the ID number (4 to 30 characters) and name are required, and the type (senior citizen or PWD) is chosen.
2. **AC-502** **Given** a non-VAT store and the default rate of 20%, **When** the discount applies to an eligible line of ₱100.00, **Then** line gross ₱100.00, VAT removed ₱0.00, discount ₱20.00, line net ₱80.00.
3. **AC-503** **Given** a VAT store (rate 12%) with "VAT exemption with the discount" on and the default rate of 20%, **When** the discount applies to an eligible taxable line of ₱112.00, **Then** line gross ₱112.00, VAT-exclusive amount ₱100.00, VAT removed ₱12.00, discount ₱20.00, line net ₱80.00; the sale's gross ₱112.00 − VAT removed ₱12.00 − discount ₱20.00 = net ₱80.00.
4. **AC-504** **Given** lines not marked eligible, **When** the discount applies, **Then** those lines are unchanged.
5. **AC-505** **Given** the discount settings, **When** the owner changes the rate (0–100%, two decimals) or the VAT-exemption switch, **Then** later sales use the new values, past sales keep theirs, and the change is audited.
6. **AC-506** **Given** a sale with the discount, **When** the receipt prints, **Then** it shows the discount type, the ID number, the name, the discount amount, the VAT removed (VAT store) and a signature line, and the sale records the settings used.
7. **AC-507** **Given** any screen or receipt that shows the discount, **When** it is shown, **Then** it never states that the amount is legally compliant; the settings screen says the rules are not yet reviewed.
8. **AC-508** **Given** a VAT store (12%) with VAT removal on, rate 20%, an eligible ₱10.00 piece product, **When** it is added twice (by scan, by search, or one of each) and the discount applies, **Then** the cart has one line of quantity 2: gross ₱20.00, VAT-exclusive ₱17.86, VAT removed ₱2.14, discount ₱3.57, line net ₱14.29, however the two units were added.
9. **AC-509** **Given** a VAT store (12%) with VAT removal on, rate 20%, **When** a sale has one eligible taxable line of ₱112.00 with the discount and one taxable line of ₱56.00 not eligible, **Then** the receipt, the saved sale and the day summary all show gross ₱168.00, VAT removed ₱12.00, discount ₱20.00, net ₱136.00, VAT included (unvalidated) ₱6.00 and VAT-exempt sales (unvalidated) ₱80.00.
10. **AC-510** **Given** a VAT store (12%) with VAT removal on, rate 20%, **When** the discount applies to an eligible taxable line of ₱112.14, **Then** VAT-exclusive ₱100.13 (10012.5 centavos rounded half away from zero), VAT removed ₱12.01, discount ₱20.03, line net ₱80.10.

---

### User Story 6 - Day summary (Priority: P2)

At the end of the day a manager or the owner sees the day's sales for a business day in Manila time: the number of sales, gross sales, the senior/PWD VAT removed and discounts, net sales, cash received, change, net cash, GCash and Maya totals, and each shift's float, expected cash, counted cash and variance.

**Why this priority**: the owner checks the day's money; the full report set is S4.

**Independent Test**: make several sales across two shifts on the same day and one just after midnight; the summary for each date adds up exactly to the sales recorded on it.

**Acceptance Scenarios**:

1. **AC-601** **Given** sales on a business day, **When** the summary is shown, **Then** every sales figure (count, gross, VAT removed, discounts, net, cash received, change, net cash, GCash, Maya, VAT included and VAT-exempt sales in a VAT store) equals the sum of the stored values of the sales completed on that Asia/Manila date, to the centavo; and for each sale and for the day, gross − VAT removed − discounts = net = net cash + GCash + Maya.
2. **AC-602** **Given** a sale completed at 23:59:59 and another at 00:00:00 Manila time, **When** the two days' summaries are shown, **Then** each sale is counted on its own day, and a shift open across that midnight appears only on its opening date, marked "continues past midnight" (also when all its sales fall after midnight).
3. **AC-603** **Given** a cashier, **When** they ask for the day summary, **Then** it is refused and audited.
4. **AC-604** **Given** the training store, **When** the summary is shown, **Then** it covers training sales only and says TRAINING.
5. **AC-605** **Given** a shift opened on D with a ₱500.00 float, a cash sale of ₱100.00 at 23:50 on D and one of ₱50.00 at 00:10 on D+1, closed with ₱650.00 counted, **When** the summaries for D and D+1 are shown, **Then** D's net cash is ₱100.00 and D+1's is ₱50.00; the shift is listed on D only, marked "continues past midnight", with expected ₱650.00 and variance ₱0.00.

---

### Permission matrix (S2 operations)

| Operation | Owner | Manager | Cashier | Cashier + manager override |
|---|:-:|:-:|:-:|:-:|
| Add / edit / turn off products, set opening stock | ✓ | ✓ | ✗ | ✗ |
| Look up products and stock at the till | ✓ | ✓ | ✓ | – |
| Open a shift (in own name) | ✓ | ✓ | ✓ | – |
| Close own shift | ✓ | ✓ | ✓ | – |
| Close another person's shift | ✓ | ✓ | ✗ | ✗ |
| Sell (cart, cash, e-wallet) in the register's open shift that you opened | ✓ | ✓ | ✓ | – |
| Sell in another person's open shift | ✗ | ✗ | ✗ | ✗ |
| Apply senior/PWD discount (rule-based, not discretionary) | ✓ | ✓ | ✓ | – |
| Print / retry printing / reprint own sales' receipts | ✓ | ✓ | ✓ | – |
| Reprint any sale's receipt | ✓ | ✓ | ✗ | ✗ |
| View the day summary | ✓ | ✓ | ✗ | ✗ |
| Change store tax, discount and receipt settings | ✓ | ✗ | ✗ | ✗ |
| Choose the printer and paper width | ✓ | ✓ | ✗ | ✗ |
| Price override, discretionary discount, void, refund | not in S2 (S3) | | | |

### Edge Cases

- A scan arrives while a dialog (weight, payment, discount) is open: it goes into the field that has focus only if that field takes text; otherwise it is ignored and the cashier is told, so a barcode never ends up as a cash amount.
- The same barcode is scanned many times quickly: each scan adds one, in order; none is lost or doubled.
- A quantity of 0 or less, a decimal quantity on a piece or pack line, more than 3 decimals on a weighed line, or a value outside ADR-0002's bounds is refused where it is typed, and again by the service.
- A line whose gross would exceed ₱10,000,000.00 is refused by the service even if no typed value is out of bounds.
- A piece quantity on a product without pieces, or a weight on a product not sold by weight, is refused.
- An e-wallet reference already used today for the same wallet: a warning is shown, the cashier may continue (a customer may pay twice).
- The cash received is less than the amount still due: the sale cannot be completed. Cash received above ₱1,000,000.00 is refused.
- The sale total is ₱0.00 (every line fully discounted): it can be completed with no payment.
- The business day changes during a shift: each sale belongs to the Manila date when it was completed; the shift belongs to the date it opened (FR-050).
- The Windows clock jumps: sale times come from the PC clock as in spec 001, and the jump is recorded (`clock.anomaly`); the sale numbers stay in order regardless.
- The disk is critical (spec 001): completing a sale is refused with the cart kept; printing a saved job still works.
- The idle lock triggers with a cart open: the cart is kept and shown again after unlock by the same person; another person unlocking (switch user) does not see it, and it is discarded.
- The application crashes with a cart open and no completion sent: the cart is lost (no sale was made). The response to a sent completion is lost (crash, timeout): the till resends the same opId or asks for its outcome (FR-023a, FR-029), so a lost response never leads to a second sale.
- A product is turned off while in a cart: completing the sale is refused, naming the line.
- The printer prints but the application stops before it records "printed": the job is "may not have printed" (AC-403, AC-407) and the next copy says REPRINT, so two "original" copies never exist.
- 1366×768 at 100–150% scaling: the till, the cart total and the payment controls stay visible without scrolling for a cart of up to 8 lines.

## Requirements *(mandatory)*

### Functional Requirements

**Catalog**

- **FR-001**: Owners and managers MUST be able to add, edit and turn off products. A product has a name (1–60 characters), zero or more barcodes (4–32 characters each, digits and letters, unique in the store across active and inactive products), a sell type (piece, pack with pieces, weighed in kg), a tax-inclusive price in centavos (₱0.01 to ₱1,000,000.00), a tax class (taxable or exempt) and a senior/PWD-eligible flag (default on).
- **FR-002**: A pack product MUST have a pieces-per-pack count (2–1000) and a piece price; its stock MUST be kept in pieces. A pack line of q packs removes q × pieces-per-pack pieces; the pack price applies per pack and the piece price per piece.
- **FR-003**: A weighed product's quantity MUST be in kg with up to 3 decimals (0.001 to 100,000).
- **FR-003a**: Every quantity and stock figure MUST be stored as integer milli-units of the product's base unit (ADR-0002): the piece for piece and pack products, the kg for weighed products. Piece and pack quantities MUST be whole numbers (1 to 100,000 per line); a fractional one is refused where it is typed and by the service (`VALIDATION`).
- **FR-004**: Opening stock MAY be entered for a product only while it has no other stock movement; it creates one opening movement.
- **FR-005**: Products MUST NOT be deleted; turning one off hides it from the till. All product changes MUST be audited with the before and after values of the changed fields.
- **FR-006**: The till MUST find an active product by exact barcode and by a case-insensitive name fragment (at least 2 characters), returning at most 50 matches.

**Shifts**

- **FR-010**: A register MUST have at most one open shift. Opening records the person, time, float (₱0.00 or more) and business date (the Manila date it opened).
- **FR-011**: Closing MUST record the counted cash, then compute expected cash (float + net cash of the shift's sales, where net cash = cash received − change) and variance (counted − expected). The count is entered before the expected amount is shown. Counted, expected, variance and the closed state are saved in one transaction, so every sale on the shift is either included in expected cash or refused because the shift is closed.
- **FR-012**: A cashier MAY close only their own shift; managers and the owner MAY close any. Closed shifts are read-only.

**Sale**

- **FR-020**: Completing a sale MUST require the register's open shift, and the signed-in person MUST be the one who opened it; otherwise the service refuses with `NO_OPEN_SHIFT` or `SHIFT_NOT_YOURS` (audited as `permission.denied`), and the till says whose shift is open and since when. The sale belongs to that shift, its register and that person.
- **FR-021**: Amounts, in centavos:
  - line gross = round half away from zero(unit price × quantity in milli-units ÷ 1000), tax-inclusive, before any reduction;
  - line VAT removed and line discount are 0 unless FR-041 applies;
  - line net = line gross − line VAT removed − line discount;
  - sale gross, VAT removed and discount are the sums of the line values; sale net (the total due) = sale gross − sale VAT removed − sale discount = the sum of line nets.

  No other rounding exists in a sale except FR-040a and FR-041. **Line identity**: lines that are not weighed and have the same product, unit (piece or pack) and unit price are one line; every add increases that line's quantity. Weighed lines are never merged. The service merges identical lines in the completion the same way before computing, so the saved sale does not depend on how the cart was entered. The service refuses (`VALIDATION`) a line whose gross exceeds ₱10,000,000.00 or rounds to ₱0.00.
- **FR-022**: Payments. A sale has at most one cash payment and any number of e-wallet payments (GCash or Maya). Each e-wallet payment has an amount of at least ₱0.01 and a reference of 6–30 letters or digits; the e-wallet amounts together MUST NOT exceed the sale net. The cash payment records cash received (₱0.00 to ₱1,000,000.00) and change, where change = cash received − (sale net − e-wallet sum) and MUST be ≥ 0. The result does not depend on the order payments are entered. Invariant, checked by the service: e-wallet sum + cash received − change = sale net, exactly. A sale whose net is ₱0.00 takes no payment.
- **FR-023**: The completion command MUST carry the client's opId, the shift shown on the till, the cart lines (product, unit, quantity, the unit price the cashier saw), the discount data if any, the payments, and the total due and change the cashier saw and confirmed. The service MUST recompute every amount and refuse the completion, saving nothing, if a unit price differs from the current catalog price (`PRICE_CHANGED`), a product is off (`PRODUCT_INACTIVE`), that shift is no longer the register's open shift (`SHIFT_CHANGED`), or the recomputed total due or change differs by any centavo from the confirmed figures (`TOTAL_CHANGED`, for example after a discount or tax setting, a tax class or an eligibility flag changed).
- **FR-023a**: The till MUST create the completion's opId when the cashier confirms payment and keep it until a response arrives. Until then, every resend (double press, timeout, service restart) MUST use the same opId, or ask for its outcome first (`op.status`). Once any response arrives, that opId is finished: after a rejection the cart stays, and the next Complete MUST use a new opId. The service keeps spec 001's rule: refusals are stored under their opId and replayed unchanged; `DISK_CRITICAL` is not stored.
- **FR-024**: The sale, lines, payments, discount record, stock movements, cash effect on the shift, sale number, print job, audit entry (`sale.completed`) and stored result MUST be saved in one local transaction. A retry with the same opId MUST return the stored result and save nothing again.
- **FR-025**: The sale number MUST be the next in a gap-free series per register, starting at 1, shown with at least 6 digits (for example 000001), separate from the internal sale identifier. Training sales use their own series in the training store.
- **FR-026**: Each sale line MUST create one stock movement (a negative quantity in milli-units of the base unit) linked to the sale line. Stock MAY go below zero; the till MUST warn on a line before payment when it would.
- **FR-027**: Completed sales, their lines, payments and stock movements MUST be append-only. Corrections are S3 (void, return) as linked records.
- **FR-028**: Every amount on a sale MUST be stored as recorded at completion (prices, discount settings, tax amounts), and so MUST the receipt header (store name and address, register name, cashier's display name), so later catalog or setting changes leave the sale and its receipts unchanged (constitution I). Originals and reprints are rendered only from the saved sale.
- **FR-029**: A completed sale MUST stay "not yet shown" (saved in the sale's own transaction) until the till that completed it acknowledges that it showed the result. When the till starts, is unlocked or reconnects, it MUST ask for the signed-in person's unacknowledged completed sale before a new cart can start, and show "Sale 000123 was completed" with total, change and print state (and offer reprint). If there is none, no sale was saved and the till starts empty. Only the person who completed it, a manager or the owner sees and acknowledges it.

**Printing**

- **FR-030**: A print job MUST be created in the sale's transaction with state `pending`; printing MUST start only after that commit. Job states: `pending`, `printing`, `printed`, `failed` (the printer or spooler refused the job before taking any data), `unknown`. Before any byte is sent, the job MUST be moved to `printing` in its own committed step, and only from `pending` or `failed`, so only one worker can claim a job; a retry of a job that is `printing` is refused. Afterwards it becomes `printed`, `failed`, or `unknown` (an error after data was taken, or an unclear outcome). A print failure MUST NOT change the sale.
- **FR-031**: At start every `printing` job MUST become `unknown`. Retrying a `failed` job prints the original. A `printed` or `unknown` job is never printed again; any further copy is a new reprint job (FR-034) and carries REPRINT, so at most one copy not marked REPRINT can exist per sale.
- **FR-032**: Printers: a **preview printer** (shows the receipt on screen and saves a text file under the data folder, kept 30 days, never in the support bundle) and a **Windows printer** by name (raw text through the Windows print spooler). The owner or a manager picks one and the paper width (58 mm = 32 characters, 80 mm = 48 characters). Real device qualification is S4.
- **FR-033**: The receipt MUST show: store name and address, register name, sale number, Manila date and time, cashier's display name, each line (name, quantity and unit, unit price, line gross), the senior/PWD section (FR-042), gross, VAT removed and discount when not zero, total due (net), each e-wallet payment (type, amount, reference), cash received, cash applied and change, the VAT lines of FR-043 in a VAT store, and the line "THIS IS NOT AN OFFICIAL RECEIPT OR INVOICE". A training sale MUST say TRAINING at the top and the bottom.
- **FR-034**: A reprint is a write command with an opId: one opId makes at most one reprint job and one `receipt.reprinted` audit entry. It uses the saved sale, says REPRINT with the reprint time, and records the `unknown` job it follows, if any. A cashier MAY reprint only sales they completed.
- **FR-035**: Receipts, screens and settings MUST NOT claim an official or compliant document. (a) Allowlist: the disclaimer of FR-033, verbatim, on receipts and receipt previews only; allowlisted text is removed before checking. (b) Denylist, matched case-insensitive and whole-word on the rest: `official receipt`, `invoice` (with or without `sales`), `VAT Reg TIN` (and `VAT Registered TIN`), `PTU`, `MIN` followed by a number or colon, `BIR`, `accredited` / `accreditation`, `compliant` / `compliance`. (c) The list lives in one shared test fixture; changing it is a spec change.

**Senior citizen / PWD discount and VAT (configurable, unvalidated)**

- **FR-040**: The owner MUST be able to set: the discount rate (default 20.00%, 0–100%), whether VAT is removed with the discount in a VAT store (default on), the store's tax status (non-VAT or VAT; default non-VAT) and the VAT rate (default 12.00%, 0.01–50.00%). Rates have two decimals. The settings screen MUST say these are defaults taken from research that has not been reviewed, and that the store is responsible for confirming them.
- **FR-040a**: VAT extraction is one rule, owned by the domain rounding module (ADR-0002): VAT-exclusive(a) = round half away from zero(a × 10000 ÷ (10000 + VAT rate in hundredths of a percent)); VAT(a) = a − VAT-exclusive(a). No other VAT formula exists. Percentages apply as round half away from zero(a × rate in hundredths of a percent ÷ 10000).
- **FR-041**: With the discount on a sale, for each eligible line: in a non-VAT store, with VAT removal off, or for an exempt-class product: VAT removed = 0 and discount = percentage of line gross; in a VAT store with VAT removal on and a taxable-class product: VAT removed = VAT(line gross), discount = percentage of VAT-exclusive(line gross). Line net follows FR-021.
- **FR-042**: The sale MUST record the discount type (senior citizen or PWD), ID number, name, rate, VAT-removal flag, store tax status and VAT rate used, and per line the VAT removed and discount. The ID number and name MUST NOT appear in logs, the support bundle or audit detail (the audit records only that a discount was applied and the sale).
- **FR-043**: In a VAT store the sale MUST store at completion: VAT included = VAT(sum of line nets of taxable-class lines with VAT removed = 0) and VAT-exempt sales = sum of line nets of exempt-class lines and of lines with VAT removed > 0. A line discounted with VAT removal off stays taxable and its VAT comes from its line net. The receipt MUST show both, labelled "VAT included (unvalidated)" and "VAT-exempt sales (unvalidated)"; the day summary shows the sums of the stored values. A non-VAT store stores 0 for both and MUST NOT show any VAT wording.

**Day summary**

- **FR-050**: Managers and the owner MUST be able to see, for a chosen Manila business date: the number of sales, gross, VAT removed (VAT store), senior/PWD discounts, net, cash received, change given, net cash (cash received − change), GCash and Maya totals, and in a VAT store VAT included and VAT-exempt sales, each the sum of stored per-sale values of the sales completed on that date, with gross − VAT removed − discounts = net = net cash + GCash + Maya. The shift section lists the shifts whose business date is that date: person, open and close times, float, net cash of all its sales, expected, counted and variance (closed shifts), each covering the whole shift; a shift is marked "continues past midnight" when it has sales on more than one date, or when it was still open after midnight of its opening date (closed later, or open now) (owner decision 2026-12-11).

**General**

- **FR-060**: Every new write command MUST follow spec 001's command rules: permission checked in the service, opId replay, audit in the same transaction, plain-language errors that say what to do.
- **FR-061**: The till MUST be fully usable from the keyboard and a scanner, with visible focus and accessible names (constitution V).
- **FR-062**: The training store MUST keep its own catalog, shifts, sales and series; nothing from training appears in the real store.

### Key Entities

- **Product**: name, sell type, price, piece count and piece price (packs), tax class, senior/PWD eligibility, active flag; current stock in integer milli-units of its base unit (the piece for piece and pack products, the kg for weighed products).
- **Barcode**: a code that belongs to exactly one product.
- **Stock movement**: a signed quantity in integer milli-units of the product's base unit, its kind (opening, sale) and its source (product setup, sale line); the stock balance is their sum.
- **Shift**: register, person who opened it, float, open time and business date; on close: who closed it, counted cash, expected cash, variance.
- **Sale**: shift, register, person, sale number, completion time and business date, totals (gross, VAT removed, discount, net, VAT included, VAT-exempt sales), currency PHP, training flag, the settings and receipt header used.
- **Sale line**: product, name and unit as sold, quantity, unit price, line gross, VAT removed, discount, line net.
- **Payment**: type (cash, GCash, Maya); e-wallet: amount and reference; cash: cash received, change and cash applied (= received − change).
- **Senior/PWD discount record**: type, ID number, name, rate and flags used.
- **Print job**: the sale, copy kind (original or reprint), state (pending, printing, printed, failed, unknown), attempts, last error, times, the opId that made it (reprints) and the job it follows.
- **Store sales settings**: tax status, VAT rate, discount rate, VAT-removal flag, printer and paper width.
- **Day summary**: derived from sales and shifts; not stored.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A trained cashier completes a 5-line cash sale (scanned) in under 30 seconds, from the first scan to the receipt.
- **SC-002**: A scanned item appears in the cart in under 0.3 seconds on the minimum PC (ENV-B), for a catalog of 5,000 products.
- **SC-003**: Completing a sale takes under 0.5 seconds (95th percentile) on ENV-B, printing excluded.
- **SC-004**: In 1,000 repeated completions (same opId) and 100 power cuts during completion, there are zero duplicate sales, numbers, stock movements or print jobs, and zero partial sales; in 100 crashes between sending a completion and showing its result, the till reports the right outcome every time.
- **SC-005**: For every sale in the test set, the receipt amounts, the saved amounts and the day summary agree to the centavo (100%).
- **SC-006**: A printer failure never loses a sale: in 100 failed prints, 100 sales remain completed and each can be printed again.
- **SC-007**: An automated check runs over every receipt variant (both widths; original, reprint, training, senior/PWD, VAT store) and every screen and settings text: after removing the FR-035 allowlist it finds no denylist match, and it confirms the disclaimer on every receipt.

## Assumptions

- One register per store, one PC, one open shift at a time (multi-till is S6).
- Prices include any tax (PD-05). The store's tax status is a setting with default non-VAT, because UD-01 recommends a non-VAT pilot merchant and is deferred.
- Senior citizen and PWD discounts use one rule set (FIS-17); the 5% basic-necessities and solo-parent discounts wait for fiscal review.
- The senior/PWD discount applies to the whole sale's eligible lines; one discount record per sale.
- No printer is available yet (UD-08). The preview printer is the default; the Windows printer path is built but not qualified on devices.
- No cash drawer; cash in and out during a shift (other than sales) is S3.
- English UI (PD-11). Peso amounts shown as ₱1,234.50.
- Synthetic data only.

## Open Decisions

| ID | Decision | Default used here | Evidence needed |
|---|---|---|---|
| UD-01 | Pilot merchant tax status (VAT or non-VAT) | **Owner 2026-12-11: keep the non-VAT default**; VAT is a setting, still unvalidated | Pilot merchant's actual status |
| UD-02 | BIR accreditation path; invoice format and serial rules (FIS-01…FIS-09) | Not built. Receipts say "not an official receipt or invoice" | Qualified PH tax review |
| OD-201 | Senior/PWD computation details (rounding per line vs per sale, items covered, the weekly cap for basic necessities) | **Owner 2026-12-11: keep as built until a qualified review**: per line, half away from zero, with merged identical lines (FR-021); all products eligible by default; the 5% basic-necessities discount (FIS-18) not built | Qualified review (FIS-17, FIS-18) |
| OD-202 | Is the ID number printed in full on the customer's receipt? | **Owner 2026-12-11: printed in full** (FIS-17 asks for capture and a signature line) | A qualified or privacy review may still change it |
| OD-203 | May a cashier close their own shift without a manager? | **Owner 2026-12-11: yes**, blind count | Pilot feedback |
| OD-204 | Should carts that were never sent survive an application crash? | **Owner 2026-12-11: no** (rescan). A sent completion is always resolved (FR-029) | Pilot feedback |

## Spec review (2026-12-11)

An independent two-lens review (money arithmetic; invariants and completeness) found 16 items; 14 were confirmed and applied above: the gross/VAT-removed/discount/net identity (FR-021), one VAT rule (FR-040a, FR-043), cash payment fields (FR-022), the confirmed total (`TOTAL_CHANGED`), line identity, whole quantities in milli-units (FR-003a), the midnight rules of the day summary (FR-050), the FR-035 allow/deny lists, the opId rule after a refusal (FR-023a), resolving a sent completion after a crash (FR-029), the print-job states (FR-030, FR-031), the shift's owner as the only seller (FR-020), and the receipt header stored with the sale (FR-028). Two were not changed: rate representation (already exact; a range was added) and customer-data storage rules (already covered by FR-042; a 30-day limit on preview files was added).

## Change log
- **2026-12-11, owner decisions after the prototype** (recorded by the coordinator): S2 accepted as the baseline; UD-01 non-VAT default kept; OD-201 kept as built until a qualified review; OD-202 ID printed in full; OD-203 a cashier may close their own shift; OD-204 unsent carts are not kept. **FR-050 / AC-602 changed**: "continues past midnight" also marks a shift that was still open after midnight of its opening date, with no sales on the later date (task T049).
