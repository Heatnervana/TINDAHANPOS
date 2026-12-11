# Evidence: US5 senior/PWD discount (T035–T038)

Date: 2026-12-11 · Dev PC · Synthetic data only. The discount rules are settings and unvalidated (OD-201); nothing claims legal compliance.

## What exists
- Pricing in `packages/domain/src/sale-pricing.ts` (FR-041): in a VAT store with VAT removal on, a taxable eligible line has VAT removed and the discount taken from the VAT-exclusive amount; otherwise the discount is a share of the line gross.
- `sale.complete` saves `sale_discount` (type, ID number, name) and the settings snapshot; the audit records only the type (FR-042).
- Window: `DiscountDialog.tsx` (type, ID, name; says the rules were not checked by a qualified reviewer); discount lines in the cart; Settings → "Sales and tax (unvalidated)" (owner) with the FR-040 notice.

## Checks
| Check | Result |
|---|---|
| `domain/test/sale-pricing.test.ts` | AC-502, AC-503, AC-508, AC-509, AC-510 examples pass |
| `service/test/scpwd.test.ts` (T035) | written **after** the code: **5 passed**: AC-501 validation; AC-502/AC-504 in a non-VAT store; AC-503/AC-509 figures and the settings snapshot in a VAT store; AC-505 audited rate change with past sales unchanged and AC-312 `TOTAL_CHANGED`; FR-042: ID and name absent from the audit, `operation_result` and the support bundle (`scanBundle`) |
| e2e `tests/e2e/specs/s2-scpwd.spec.ts` (T038) | **1 passed** (written after the code): AC-502 in the default non-VAT store (₱112.00 → ₱89.60, discount −22.40, no VAT lines); the owner switches to VAT in Settings; AC-503 (VAT removed −12.00, discount −20.00, total ₱80.00, "VAT-exempt sales (unvalidated)"). Both receipts show the ID, the name, the signature line and the disclaimer |

A first run failed in the store setup step (a 5 s wait for the recovery-code screen) while the crash tests were loading the CPU; it passed when run alone.
