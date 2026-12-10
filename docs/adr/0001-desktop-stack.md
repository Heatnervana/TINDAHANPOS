# ADR-0001: Desktop stack

**Status**: Proposed. **Core stack: gate G-A spikes passed on the dev PC, including a per-machine Program Files install (2026-12-10; evidence `specs/001-store-foundation/evidence/spk-01.md`, `spk-05.md`, `spk-15.md`) with the amendments below. Final acceptance needs the same runs on clean Win 10/11 VMs.** Acceptance is split by the gates in [specs/001-store-foundation/plan.md § Spike gates](../../specs/001-store-foundation/plan.md#spike-gates): the core stack after gate G-A, and the printing section after gate G-C · 2026-12-10
**Evidence**: [research/stack-hardware-research.md](../research/stack-hardware-research.md). Versions come from npm on 2026-12-10. That brief marks its unverified claims.

## Context
We need an offline Windows installer, a local SQLite database, raw ESC/POS printing, HID scanners, a small team with web/TypeScript skills, and domain logic that a future LAN host can reuse without Electron.

## Decision
| Concern | Choice (pinned at scaffold time; exact versions go in the lockfile) |
|---|---|
| Shell | Electron 45.x (Node 24.x inside). Track the 3 supported majors; one planned major upgrade about every 16 weeks |
| Build | electron-vite 6.x; Vite 8.x |
| UI | React 19.x, TypeScript 7.x (keep TypeScript 6 alongside for lint tools until TS 7.1 exposes the compiler API), Tailwind CSS 4.x, owned shadcn/ui components adapted to DESIGN.md |
| Validation | zod 4.x for command schemas (packages/contracts) |
| Database | better-sqlite3 13.x. It uses the **bundled N-API prebuild and is not rebuilt** (`npmRebuild: false`, no `@electron/rebuild`). WAL + `synchronous=FULL` + `foreign_keys=ON`. One writer connection |
| Service host | Electron `utilityProcess` running plain Node code (no `electron` imports in packages/*). Fallback: main process plus a worker for reports (SPK-05) |
| Backup | `db.backup()` for snapshots, Back up now and scheduled backups (one mechanism; `VACUUM INTO` is not used in S1); `PRAGMA integrity_check` on every copy |
| Printing | `@point-of-sale/receipt-printer-encoder` (pure JS) → RAW job to the Windows spooler via koffi→winspool, with a small signed helper EXE as fallback (SPK-06). Drawer kick via ESC/POS `ESC p` |
| Packaging | electron-builder 26.x, `nsis` target (offline, not `nsis-web`), per-machine, assisted UI. `asarUnpack` for `.node` |
| Hardening | contextIsolation, sandbox, CSP, navigation lockdown, Electron fuses via `@electron/fuses` in `afterPack` (SPK-15) |
| Signing | OV code-signing certificate on a cloud HSM. Azure Artifact Signing is not available to a PH publisher. Sign the exe, uninstaller, DLLs **and `.node`** files (Smart App Control). Budget a yearly renewal (UD-09) |
| Updates | Manual signed installer in release 1; electron-updater later |
| Tests | Vitest, fast-check, Playwright `_electron` |
| `node:sqlite` | Rejected for release 1 (still experimental) |

## Amendments from the gate G-A spikes (2026-12-10)
1. **UI scheme**: serve the renderer from a custom privileged scheme `app://bundle/` via `protocol.handle`, not `file://` (required once `GrantFileProtocolExtraPrivileges` is off). CSP is a response header.
2. **Service threading**: the utilityProcess main thread only runs short transactions. Reports, exports, backups and integrity checks run in `worker_threads` with their own connections (scan p95 2 ms vs 0.4–2.1 s otherwise).
3. **Backups**: `db.backup()` copies inherit WAL; set `journal_mode=DELETE` on the copy before `integrity_check` and the rename to `.posbak`.
4. **Native integrity**: a sha256 manifest of unpacked `.node` files is stored inside the integrity-checked asar and verified before `require`. Also Authenticode-sign the `.node` files.
5. **Debug switches**: refuse to start with `--remote-debugging-port`/`-pipe` (no fuse covers them); a sub-second residual window is accepted.
6. **Install scripts**: keep better-sqlite3 out of npm `allowScripts` so that nothing is compiled; optionally import `better-sqlite3/win32-x64`.
7. Measured: installer 117 MB, unpacked 361 MB; Electron 45.7.0 = Node 24.23.0 / Chromium 156; better-sqlite3 13.2.0 = SQLite 3.54.1.

## Alternatives considered
- **Tauri 2**: smaller install. But WebView2 version drift on offline tills, Rust added to a TS team, and less mature raw printing in JS. Revisit only if the Electron size or upgrade cadence becomes a real problem.
- **.NET 10 (WPF/WinUI)**: best native printing and smaller runtime risk. But it gives up the TS/React skills and the shared TS domain code for the LAN host. Choose it if SPK-01 and SPK-06 both fail.

## Consequences and risks (RK-ids = R-ids in research §8)
RK-1 prebuild-on-Electron risk; RK-2 ₱ glyph on printers (SPK-08); RK-3 Windows printer-driver end of servicing and Protected Print Mode (qualify the Generic/Text-Only RAW path); RK-4 signing cost and route; RK-5 Electron cadence; RK-6 FULL-fsync latency on low-end disks (SPK-03; NORMAL is not an allowed fallback for sales); RK-7 utilityProcess + native addon stability.
