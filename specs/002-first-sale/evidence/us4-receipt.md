# Evidence: US4 receipt and printing (T027–T034)

Date: 2026-12-11 · Dev PC · Synthetic data only. No receipt printer was available (UD-08).

## What exists
- `packages/domain/src/receipt.ts`: plain text of 32 or 48 columns from the saved sale only; long names wrap; "P" for the peso sign; TRAINING at top and bottom; REPRINT with the reprint time; the senior/PWD section with ID, name and a signature line; "VAT included (unvalidated)" / "VAT-exempt sales (unvalidated)" in a VAT store; the disclaimer "THIS IS NOT AN OFFICIAL RECEIPT OR INVOICE".
- `packages/domain/src/receipt-wording.ts`: the one FR-035 allowlist and denylist.
- `packages/service/src/jobs/print.ts`: the queue. A job is claimed (pending/failed → printing) in its own commit before any byte is sent; printed, failed or unknown afterwards (audited `print.failed` / `print.unknown`). At start, jobs left printing become unknown. A wake during the end of a loop is not lost. A closed store stops the queue. Preview printer: an atomic text file under `<data>/receipts/<store>/<date>/`, folders older than 30 days deleted at start.
- `packages/service/src/jobs/windows-printer.ts`: PowerShell + winspool P/Invoke, RAW, ESC/POS init and cut, CP437; exit 2 = failed (refused before data), anything else or a timeout = unknown.
- `packages/service/src/commands/receipt.ts`: `print.retry` (failed originals only), `receipt.reprint` (one REPRINT job per opId, following the latest unknown job, audited `receipt.reprinted`), `print.jobs`, `receipt.preview`.
- Window: the result panel with the print state, the receipt text, Print again / Reprint; "Receipts" (today's sales); Settings → Receipt printer (owner, manager).

## Checks
| Check | Result |
|---|---|
| `domain/test/receipt.test.ts` (T027) | red (module missing) first, then **7 passed**: 12 variants (3 sales × 2 widths × original/reprint) within width, with the disclaimer, no denylisted word, no ₱ glyph |
| `service/test/print.test.ts` (T028) | first run after the queue: 7 failed / 2 passed from a lost-wake bug; **9 passed** after the fix |
| `service/test/windows-printer.test.ts` (T032) | **5 passed** (after the code): bytes, CP437, exit-code mapping, timeout → unknown, spawn failure → failed |
| Fault `tools/fault/print.fault.ts` (T029) | **passed**: 20 kills inside the printer after the claim; each time the job is "printing", becomes "unknown" (audited) at the next start, is not printed, a retry is refused, and the next copy is a REPRINT |
| e2e `s2-first-sale.spec.ts` (T034) | **passed**: the preview printer prints the original; the receipt shows the disclaimer and "GCash GC1234567"; a reprint from Receipts |

Not done in the e2e: 32-column preview, and a missing Windows printer name giving "did not print" then a retry after switching back (service tests cover the states).
