# Quickstart: 002 First Sale

How to run and check S2 on the dev PC. Data is synthetic. Prerequisites and S1 commands: [S1 quickstart](../001-store-foundation/quickstart.md).

## Run the app
```powershell
npm run dev -w @tindahanpos/desktop
```
1. Set up a store (or open the training store).
2. As the owner: **Products** → add:
   - "Test Pancit Noodles" (piece, ₱15.00, barcode 4800000000017, opening stock 24);
   - "Test Cigarettes 20s" (pack of 20, ₱180.00, piece price ₱10.00, opening stock 5 packs);
   - "Test Rice" (weighed, ₱52.00/kg, opening stock 25.000 kg).

   All names, codes and prices are synthetic.
3. **Till** → open a shift with ₱1,000.00.
4. Type the barcode and press Enter. Search "cigarettes" and add 3 pieces. Add rice at 0.750 kg.
5. Pay cash ₱100.00. The change is shown. The receipt preview says "THIS IS NOT AN OFFICIAL RECEIPT OR INVOICE".
6. **Close shift**: count ₱1,084.00. The expected cash and the variance are shown.
7. **Day summary** (owner or manager): the figures match the sales.

## Automated checks
| What | Command | Proves |
|---|---|---|
| Money rules (spec examples, rounding, identities) | `npx vitest run --project domain` | FR-021, FR-040a–FR-043, AC-502/503/508–510, AC-317 |
| Commands, permissions, replay | `npx vitest run --project service` | US1–US6 service rules, matrix rows, FR-023/023a, FR-029–FR-031 |
| Migration 0004 on an S1 store | `npx vitest run --project store-sqlite` | R-202: audit chain intact after the rebuild |
| Crash during sale and print | `npm run fault` | SC-004, AC-314, AC-407 |
| Till end to end | `npm run e2e` | US1–US6 in the real app |
| Wording | part of `npm run verify` | FR-035, SC-007 |
| Everything | `npm run verify` | typecheck, lint, format, unit tests |

Evidence goes in `specs/002-first-sale/evidence/` per user story, as in S1.
