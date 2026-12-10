# SPK-01: packaged better-sqlite3 (task T001)

**Status**: PASS on the dev PC (2026-12-10). **Still open**: the same run on clean ENV-A (Win 11) and ENV-A10 (Win 10) VMs, and an actual per-machine NSIS install into Program Files (needs an admin/UAC prompt).

## Setup
| Item | Value |
|---|---|
| Machine | Dev PC, Windows 10 Pro 22H2 (10.0.19045), x64. **No Visual Studio / C++ build tools** (`vswhere` absent) |
| Spike | `spikes/stack-core/` (throwaway; never merged) |
| Versions | Electron 45.7.0 (Node 24.23.0, Chromium 156.0.8078.129, N-API 10); better-sqlite3 13.2.0 (SQLite 3.54.1); electron-builder 26.18.0; @electron/fuses 2.1.3 |
| Builder config | `npmRebuild:false`, `nodeGypRebuild:false`, `buildDependenciesFromSource:false`, `asarUnpack: **/*.node`, only `prebuilds/win32-x64.node` shipped |
| Path with spaces | Yes: `C:\Users\Stat\Desktop\POS SYSTEM\…\release\win-unpacked\` and data in `%TEMP%\tindahanpos spike data\` |

## Results
| Check | Result |
|---|---|
| npm install compiled nothing | npm 11 `allow-scripts` **blocked** better-sqlite3's implicit `node-gyp rebuild`, so no `build/Release` binary exists to shadow the prebuild |
| Main process opens DB | ✅ WAL, `synchronous=2` (FULL), insert + read |
| utilityProcess opens DB | ✅ same |
| Which binary loaded (both processes, from `process.report` shared objects) | `…\resources\app.asar.unpacked\node_modules\better-sqlite3\prebuilds\win32-x64.node`. This is the bundled N-API prebuild; it was not rebuilt |
| NSIS installer builds | ✅ `TindahanPOS Spike Setup 0.0.1.exe`, 122,276,104 bytes (117 MB), sha256 `fe4f0e90…281a7b`, per-machine, unsigned. Unpacked app 361 MB |
| Per-machine install + run from Program Files | ⏳ not run (needs UAC approval) |
| Clean VM, no dev tools | ⏳ not run |

Raw: [raw/spk-packaged-run.json](raw/spk-packaged-run.json) (packaged app, full checks) and [raw/spk-15-attacks.json](raw/spk-15-attacks.json) (`packagedBaseline`).

## Findings for the real build
1. Keep better-sqlite3 **out** of npm's `allowScripts`. The blocked install script is what guarantees that no stray compiled binary shadows the prebuild (research R-1).
2. Optionally import `better-sqlite3/win32-x64` (a package export) so that the loader requires the prebuild directly and never checks `build/Release`.
3. electron-builder downloads Electron, NSIS and 7-Zip on the **build** machine. The installer itself needs no network.
