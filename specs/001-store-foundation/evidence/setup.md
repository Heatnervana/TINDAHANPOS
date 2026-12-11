# Phase 1 setup evidence (tasks T005–T010)

Dev PC, Windows 10 22H2, Node 24.18.0, npm 11.16.0. 2026-12-10. Commands run from the repo root.

| Check | Command | Result |
|---|---|---|
| Type check (TS 7.0.2, every workspace + tools) | `npm run typecheck` | ✅ 0 errors |
| Lint (ESLint 10.16, typed via TS 6.0.3) | `npm run lint` | ✅ 0 problems |
| Format | `npm run format:check` | ✅ clean |
| Unit tests (Vitest 5.1.2, 5 projects) | `npm test` | ✅ 4 files, 19 tests: build id, money-division rule, fixture generator, better-sqlite3 WAL/FULL smoke on a real file |
| Lint rules fire in the real config | probe files in `packages/service` and `packages/domain` (deleted after) | ✅ `electron` import rejected in both; `total / 3` on a branded `Centavos` (neutral variable name) rejected in service, allowed in domain |
| App build (electron-vite 6 / Vite 8) | `npm run build` | ✅ main ESM, preload CJS (sandbox), renderer React + Tailwind |
| E2E (Playwright 1.65.2 `_electron`) | `npm run test -w @tindahanpos/e2e` | ✅ shell loads from `app://bundle/index.html`; no `require`/`process` in the renderer; bridge exposes only `build` |
| Installer (electron-builder 26.18) | `npx electron-builder --config electron-builder.yml --win --x64` in `apps/desktop` | ✅ `TindahanPOS-Setup-0.1.0.exe`, 121,473,968 bytes, per-machine NSIS with `build/installer.nsh` compiled |
| Fuses in the packaged exe | `npx @electron/fuses read --app release/win-unpacked/TindahanPOS.exe` | ✅ RunAsNode, NODE_OPTIONS, inspect args, file-protocol privileges disabled; ASAR integrity and only-load-from-asar enabled |
| Packaged app starts with fuses | launch `win-unpacked/TindahanPOS.exe` | ✅ window "TindahanPOS" shown after 8 s; with `--remote-debugging-port` it exits with code 3 |
| Build id (FR-052) | `node tools/build-info.ts` | ✅ `0.1.0+dev.b11ddb6.dirty` (commit now f7e6d0b†) |
| Fixtures (T010) | `node tools/fixtures/generate.ts` twice | ✅ 15 users + 250,000 audit rows (90.8 MB NDJSON) in ~4 s; identical sha256 across runs |
| Installer creates `%PROGRAMDATA%\TindahanPOS` with Users-Modify and keeps it on uninstall | needs an elevated install | ⏳ not run (T009 stays open) |

Findings recorded during setup:
1. **TypeScript 6 + 7 side by side**: `typescript` = 6.0.3 (typescript-eslint 8.75 requires `<6.1`, and needs the compiler API that TS 7.0 lacks); `typescript7` = npm alias of 7.0.2, run through `tools/tsc7.ts` for type checks.
2. **No top-level `await` in the Electron main entry**: Playwright's `_electron` loader holds the `ready` event until the main module finishes evaluating, so a top-level `await app.whenReady()` deadlocks the e2e run.
3. **E2E runs against the unpackaged build** (`apps/desktop/out`). Playwright needs the inspect and remote-debugging switches, which the fused, packaged build refuses by design. Packaged security stays covered by the SPK-15 attack script.
4. npm 11 `allow-scripts` left `better-sqlite3` and `electron-winstaller` scripts unrun, as intended (no native compile; electron-winstaller is unused because the NSIS target does not need it).
5. Minor: electron-vite leaves the renderer bundle unminified (565 kB). Revisit when bundle size matters.

† 2026-12-11: the commit author email was rewritten to the GitHub noreply address before the first push. The code is unchanged, but the commit IDs changed; the new ID follows each old one.
