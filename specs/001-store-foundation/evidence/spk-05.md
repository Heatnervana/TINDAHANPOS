# SPK-05: utilityProcess responsiveness and crash-restart (task T002)

**Status**: PASS on the dev PC (2026-12-10), dev and packaged builds, **with a design amendment**: reports and backups must run in worker threads. ENV-B (low-end till) timing is still open.

## Method
`spikes/stack-core`: the renderer talks to the utilityProcess service over a `MessagePort`. 100,000 synthetic sale lines across 2,000 products. A barcode lookup ("scan") is sent at **5 scans/s for 15 s** while the service repeatedly runs a group-by report (34,000 result rows) **and** a `db.backup()` with `integrity_check`. Renderer frames are measured with `requestAnimationFrame`.

## Results (scan round-trip, ms; 3 fresh dev runs plus 1 packaged run)
| Where the report and backup run | p50 | p95 | max | Target p95 < 100 |
|---|---|---|---|---|
| Idle (no load) | 1.3 | 1.6–2.3 | 2.8 | ✅ |
| **Report and backup both in worker threads** | 0.6–1.0 | **1.8–2.5** | 2–136 | ✅ |
| Report in a worker, backup on the service thread | 254–354 | 683–2125 | 2727 | ❌ |
| Both on the service thread | 138–205 | 392–539 | 734 | ❌ |

- Renderer frames: 0 gaps over 50 ms in every mode. The UI never froze, because the DB lives outside the renderer and main processes.
- Typical report time 133–182 ms. Backup of 4.7 MB plus integrity check 300–650 ms.
- One earlier exploratory run showed p95 78 ms for "backup on the service thread". The three controlled runs did not reproduce it, so that layout is rejected.

## Crash-restart
| Check | Result (4 runs) |
|---|---|
| Kill utilityProcess → renderer shows "Reconnecting to the store service…" | ✅ down event in ~300 ms |
| Supervisor restarts the service, new port delivered | ✅ reconnected 262–559 ms after the kill |
| A scan in flight during the outage | Rejected with "service down" (the client must retry; never silently lost) |
| Committed write survives | ✅ row counts identical before and after |
| Retry with the same `opId` after restart | ✅ returns the stored result `{replayed:true}`, no duplicate row |

Raw: [raw/spk-dev-run-1.json](raw/spk-dev-run-1.json), [-2](raw/spk-dev-run-2.json), [-3](raw/spk-dev-run-3.json), [-4](raw/spk-dev-run-4.json).

## Design amendments
1. The service thread only runs short transactions. **Reports, exports, backups and integrity checks run in `worker_threads` with their own connection** (read-only where possible).
2. `db.backup()` copies keep WAL mode. Set `journal_mode=DELETE` on the copy before verifying it, so a `.posbak` is one self-contained file (research R-10).
3. In-flight requests fail fast on a service restart. The renderer re-sends writes with the **same** `opId`.
