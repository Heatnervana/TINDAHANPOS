# Data model: 002 First Sale

Phase 1 output of `/speckit-plan`. These are the migration **0004** additions to the S1 store database ([S1 data model](../001-store-foundation/data-model.md)). All tables are `STRICT`. IDs are UUIDv7 text. Times are `*_utc` ISO-8601 text, plus `business_date` (YYYY-MM-DD, Asia/Manila) where reports need it. Money is INTEGER centavos. Quantities are INTEGER milli-units of the product's base unit (ADR-0002). Rates are INTEGER hundredths of a percent (20.00% = 2000).

## Tables

### `sales_settings` (exactly one row; created by the migration with defaults)
| Field | Type | Rules |
|---|---|---|
| id | INTEGER PK | = 1 |
| tax_status | TEXT | `non_vat` (default) \| `vat` (FR-040; unvalidated) |
| vat_rate | INTEGER | 1–5000, default 1200 |
| scpwd_rate | INTEGER | 0–10000, default 2000 |
| scpwd_vat_removal | INTEGER | 0/1, default 1 |
| printer_kind | TEXT | `preview` (default) \| `windows` |
| printer_name | TEXT NULL | Windows printer name when `windows`; 1–200 chars |
| paper_width | INTEGER | 32 \| 48 characters, default 48 |
| updated_utc | TEXT | |

Changes are audited as `settings.changed` with target `sales` and `{before, after}` holding the changed fields (an S1 code, the same shape as the S1 settings).

### `product`
| Field | Type | Rules |
|---|---|---|
| product_id | TEXT PK | |
| name | TEXT | 1–60 chars |
| search_name | TEXT | lower-cased `name`, for search (R-211); indexed |
| sell_type | TEXT | `piece` \| `pack` \| `weighed`; immutable after the first stock movement |
| price | INTEGER | 1–100,000,000 centavos: the piece price (piece), pack price (pack), price per kg (weighed) |
| pieces_per_pack | INTEGER NULL | 2–1000 when `pack`, else NULL |
| piece_price | INTEGER NULL | 1–100,000,000 when `pack`, else NULL |
| tax_class | TEXT | `taxable` \| `exempt` |
| scpwd_eligible | INTEGER | 0/1, default 1 |
| active | INTEGER | 0/1 |
| created_utc, updated_utc | TEXT | |

There is no DELETE (trigger). Base unit: the piece for `piece` and `pack`, the kg for `weighed`.

### `barcode`
| Field | Type | Rules |
|---|---|---|
| code | TEXT PK | 4–32 chars, `[0-9A-Za-z]`; unique across all products (AC-102) |
| product_id | TEXT FK → product | |

A barcode is removed from a product with DELETE (it is catalog data, not history). Audited through `product.updated`.

### `stock_movement` (append-only)
| Field | Type | Rules |
|---|---|---|
| movement_id | TEXT PK | |
| product_id | TEXT FK | |
| kind | TEXT | `opening` \| `sale` (S3 adds more) |
| qty_milli | INTEGER | signed, non-zero; whole pieces are multiples of 1000 |
| sale_line_id | TEXT NULL FK | set for `sale` |
| at_utc | TEXT | |

The stock balance is `sum(qty_milli)` per product (index on product_id). Triggers forbid UPDATE and DELETE. At most one `opening` row per product, and only as its first movement (checked in the handler, plus a unique partial index on `(product_id) WHERE kind = 'opening'`).

### `shift`
| Field | Type | Rules |
|---|---|---|
| shift_id | TEXT PK | |
| register_id | TEXT FK | |
| opened_by | TEXT FK → app_user | |
| opened_utc | TEXT | |
| business_date | TEXT | Manila date at opening |
| opening_float | INTEGER | 0–100,000,000 |
| closed_by | TEXT NULL FK | |
| closed_utc | TEXT NULL | |
| counted | INTEGER NULL | ≥ 0 |
| expected | INTEGER NULL | opening_float + net cash |
| variance | INTEGER NULL | counted − expected |

- Unique partial index `(register_id) WHERE closed_utc IS NULL`: one open shift.
- A trigger allows exactly one UPDATE: the close, from all-NULL close fields to all-set. Nothing else changes, and there is no DELETE.

### `sale_series`
| Field | Type | Rules |
|---|---|---|
| register_id | TEXT PK FK | |
| next_no | INTEGER | ≥ 1; moves forward only (trigger) |

### `sale` (append-only)
| Field | Type | Rules |
|---|---|---|
| sale_id | TEXT PK | |
| sale_no | INTEGER | per register; unique `(register_id, sale_no)` |
| register_id, shift_id, user_id | TEXT FK | |
| completed_utc | TEXT | |
| business_date | TEXT | Manila date at completion; indexed |
| currency | TEXT | `PHP` |
| gross, vat_removed, discount, net | INTEGER | CHECK net = gross − vat_removed − discount, all ≥ 0 |
| cash_received, change_given | INTEGER | ≥ 0; CHECK change_given ≤ cash_received |
| ewallet_total | INTEGER | ≥ 0; CHECK ewallet_total + cash_received − change_given = net |
| vat_included, vat_exempt_sales | INTEGER | ≥ 0 (0 in a non-VAT store) |
| settings_json | TEXT | JSON snapshot: tax_status, vat_rate, scpwd_rate, scpwd_vat_removal |
| header_json | TEXT | JSON snapshot: business name, address, register name, cashier display name, store kind (FR-028) |
| op_id | TEXT | the completion's opId (unique) |

### `sale_line` (append-only)
| Field | Type | Rules |
|---|---|---|
| sale_line_id | TEXT PK | |
| sale_id | TEXT FK | |
| line_no | INTEGER | 1… |
| product_id | TEXT FK | |
| name | TEXT | as sold |
| unit | TEXT | `piece` \| `pack` \| `kg` |
| qty_milli | INTEGER | > 0 (in the line's unit: packs, pieces or kg) |
| unit_price | INTEGER | > 0 |
| gross, vat_removed, discount, net | INTEGER | CHECK net = gross − vat_removed − discount, ≥ 0 |
| tax_class | TEXT | as sold |
| scpwd_applied | INTEGER | 0/1 |

The stock movement of a pack line is `−qty_milli × pieces_per_pack` (milli-pieces).

### `sale_payment` (append-only)
| Field | Type | Rules |
|---|---|---|
| payment_id | TEXT PK | |
| sale_id | TEXT FK | |
| kind | TEXT | `cash` \| `gcash` \| `maya` |
| amount | INTEGER | e-wallet: amount ≥ 1. Cash: the cash received |
| change_given | INTEGER | cash only, ≥ 0; 0 for e-wallets |
| reference | TEXT NULL | e-wallet: 6–30 `[0-9A-Za-z]` |

There is at most one cash row per sale (unique partial index).

### `sale_discount` (append-only; personal data)
| Field | Type | Rules |
|---|---|---|
| sale_id | TEXT PK FK | |
| kind | TEXT | `senior` \| `pwd` |
| id_number | TEXT | 4–30 chars |
| customer_name | TEXT | 1–80 chars |

These fields are never copied to audit detail, `operation_result`, logs or the support bundle (FR-042).

### `print_job`
| Field | Type | Rules |
|---|---|---|
| job_id | TEXT PK | |
| sale_id | TEXT FK | |
| copy | TEXT | `original` \| `reprint`; unique partial index `(sale_id) WHERE copy = 'original'` |
| state | TEXT | `pending` \| `printing` \| `printed` \| `failed` \| `unknown` |
| attempts | INTEGER | ≥ 0 |
| last_error | TEXT NULL | short code, never receipt text |
| follows_job_id | TEXT NULL FK | for a reprint after an `unknown` job |
| requested_by | TEXT FK → app_user | |
| op_id | TEXT NULL | reprints |
| created_utc, updated_utc | TEXT | |

```mermaid
stateDiagram-v2
  [*] --> pending: in the sale's / reprint's transaction
  pending --> printing: claim (own transaction, conditional UPDATE)
  failed --> printing: retry (claim)
  printing --> printed
  printing --> failed: refused before any data was sent
  printing --> unknown: error after data, timeout
  printing --> unknown: found at start-up
  printed --> [*]
  unknown --> [*]: never printed again; a reprint is a new job
```

Transitions are enforced by a trigger, which allows only the edges above.

### `till_result` (FR-029)
| Field | Type | Rules |
|---|---|---|
| sale_id | TEXT PK FK | inserted in the sale's transaction |
| user_id | TEXT FK | who completed it |
| acked_utc | TEXT NULL | set once by `sale.ackResult`; no other update |

## Audit codes added (the `audit_entry.event` CHECK list, rebuilt by 0004)
`product.created`, `product.updated`, `shift.opened`, `shift.closed`, `sale.completed`, `receipt.reprinted`, `print.failed`, `print.unknown`.

Their detail carries IDs, numbers and amounts. It never carries the senior/PWD ID or name, and never receipt text.

## Migration 0004 steps (one transaction, after S1's verified snapshot)
1. Create the tables, indexes and triggers above.
2. Insert `sales_settings` with its defaults, and one `sale_series` row per register (`next_no` = 1).
3. Rebuild `audit_entry`:
   1. create `audit_entry_new` with the same columns and the wider CHECK;
   2. `INSERT … SELECT` every row in seq order;
   3. drop the old table;
   4. rename the new one;
   5. recreate its index and its no-update/no-delete triggers, and 0003's `audit_head_follow`.

   The S1 upgrade then verifies the chain and `audit_head` before it commits.
