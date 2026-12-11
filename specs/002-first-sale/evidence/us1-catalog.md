# Evidence: US1 catalog (T012–T015)

Date: 2026-12-11 · Dev PC · Synthetic data only.

## What exists
- `packages/service/src/commands/catalog.ts`: `product.create`, `product.update`, `product.list` (catalog.manage), `product.lookup` (anyone signed in; exact barcode, or a name fragment of at least 2 characters through an escaped `LIKE`, active products only, at most 50).
  - Barcodes are unique across active and inactive products (`BARCODE_TAKEN` names the product).
  - Opening stock only while the product has no stock movement (`OPENING_STOCK_LOCKED`).
  - Stock is `sum(stock_movement.qty_milli)`. The sell type is fixed by a trigger.
  - Audited `product.created` (all fields) and `product.updated` (`{productId, before, after}` of the changed fields).
- Window: `features/products/ProductsScreen.tsx` and `ProductForm.tsx` (search, add, edit, turn off/on; pack stock as "5 packs + 0 pc"), nav entry "Products" for `catalog.manage`. Peso and quantity input in `lib/money-input.ts`.

## Checks
| Check | Result |
|---|---|
| `service/test/catalog.test.ts` (T012) | red 10/10 first, then **10 passed** |
| `desktop lib/money-input.test.ts` | 3 passed (not test-first) |
| e2e `tests/e2e/specs/s2-first-sale.spec.ts` (T015, combined with T019, T026, T034, T042) | **passed**: 3 products added in the real app (piece with barcode, pack of 20 with piece price, weighed); pack stock shown as "5 packs + 0 pc"; after the sale the noodles show "22 pc" |

Not done in the e2e: changing a price and turning a product off through the window (covered by the service tests only).
