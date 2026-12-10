# Research brief: desktop stack and POS hardware (release 1)

**Status**: Research input · 2026-12-10 · Feeds ADR-0001 (desktop stack), ADR-0003, PD-01, PD-08, PD-09, UD-08
**Scope**: Offline Windows 11 x64 single-till POS for small PH retailers. No code was written and no packages were installed. Versions come from `npm view` run on 2026-12-10, and every other claim carries a URL.
**Markers**: **[UNVERIFIED]** means inference, vendor folklore or a doc that could not be fetched, so a spike or primary source has to confirm it. **[FINDING]** means a result that changes an assumption in an existing project doc.

---

## 1. Current versions (npm registry, queried 2026-12-10)

| Package | `latest` | Published | Notes |
|---|---|---|---|
| electron | **45.7.0** | 2026-12-09 | 45.0.0 went stable on 2026-10-20 with Chromium M156 and Node v24.22.0. EOL is about 2027-04-27 (tentative). 46 is in beta (`46.0.0-beta.2`) with stable planned for 2027-01-05 (tentative) [1] |
| electron-vite | **6.0.0** | 2026-10-14 | Peer deps are `vite ^6 \|\| ^7 \|\| ^8` and `@swc/core ^1`. No 6.0 changelog was found, so read the repo CHANGELOG before adopting it **[UNVERIFIED content]** |
| electron-builder | **26.18.0** | 2026-10-20 | The `v26` tag is 26.18.1 and `next` is 27.0.0-alpha.17. The docs site now shows **v27** config (`win.sign.type`), which differs from v26 (`win.azureSignOptions`/`signtoolOptions`) [8][9] |
| electron-updater | **6.8.11** | 2026-10-20 | NSIS is the only auto-updatable Windows target [10] |
| better-sqlite3 | **13.2.0** | 2026-11-14 | N-API, prebuilds ship inside the package, `engines.node >=22` (see §2). Avoid 13.1.0, which is marked "NOT A VIABLE RELEASE" [3] |
| react | **19.3.1** | 2026-10-14 | |
| typescript | **7.0.2** | 2026-07-08 | TS 7 is the Go-native compiler (stable 2026-07-08). It has **no programmatic API until 7.1**, so tools that use the API (typescript-eslint, some plugins) need TS 6 side by side (`typescript6`/`tsc6`) [21] |
| tailwindcss | **4.3.5** | 2026-11-06 | shadcn/ui supports Tailwind v4 [22] |
| vite | **8.4.2** | 2026-12-08 | |
| zod | **4.6.7** | 2026-10-12 | |
| valibot | **1.6.0** | 2026-12-04 | |
| @electron/rebuild | 4.2.1 | 2026-10-06 | Not needed for better-sqlite3 13 (see §2) |
| @electron/fuses | 2.1.3 | 2026-06-29 | |

**Electron support policy**: Electron supports the latest **3** stable majors. Only the latest minor of each is supported, and the oldest line gets security fixes only. A new major ships every 8 weeks [2]. Today 43, 44 and 45 are supported. When 46 ships (about 2027-01-05), 43 drops [1]. Electron's `main` branch moves to even-numbered Node lines once they reach Active LTS [2]. Electron 45 embeds **Node 24.22.0** and 46 is scheduled for Node 26.14.0 [1]. Check `process.versions` at runtime, because minors can bump Node.

**Implication**: Expect an Electron major upgrade roughly every 16 weeks for the product to stay supported. Budget it as routine work, rehearsed by SPK-02.

**Zod vs Valibot**: Both are current. Use **zod 4** at the IPC boundary and for config/import validation. It is more widely known, and bundle size matters little in a desktop app. Valibot is a fine alternative if the renderer bundle size ever matters. This is a judgement, not a sourced finding.

## 2. SQLite: better-sqlite3 on current Electron

**Packaging model (changed in v13)**: v13.0.0 (2026-07-21) was "the first version of better-sqlite3 to run on the N-API". It removed `prebuild-install`, and prebuilt binaries are "published with the package itself" and "should theoretically work across different versions of Node.js and Electron" [3]. The 13.2.0 tarball ships `prebuilds/win32-x64.node` (about 2 MB) along with `deps/`, `src/` and `binding.gyp`. It has **no install script** and sets `"gypfile": false` [4]. The loader (`lib/binding.js`) tries `build/Debug`, then `build/Release`, then `prebuilds/<platform>-<arch>.node`. It also accepts a `nativeBinding` path option [5].

Consequences:
- **[FINDING]** `quality-release-plan.md` says the module is "rebuilt for the shipped Electron ABI". With v13 a rebuild should be unnecessary because N-API is ABI-stable across runtimes. A rebuild is also **risky**: if `@electron/rebuild` or electron-builder `npmRebuild`/`install-app-deps` compiles a `build/Release` binary, the loader prefers it over the prebuild [5]. Recommended configuration: no `@electron/rebuild`, set electron-builder `npmRebuild: false` **[UNVERIFIED that electron-builder 26 would otherwise rebuild it]**, and verify in SPK-01 that the packaged app loads `prebuilds/win32-x64.node`.
- "Theoretically" is the maintainers' own word [3]. Electron-specific N-API problems, such as V8 memory-cage limits on external buffers, are possible but undocumented here **[UNVERIFIED]**. SPK-01 and SPK-02 cover this.
- **asar**: native `.node` files cannot load from inside `app.asar`, so they must be unpacked [6]. electron-builder normally detects and unpacks native modules, but add an explicit `asarUnpack: ["**/node_modules/better-sqlite3/**"]` **[UNVERIFIED smart-unpack behaviour on 26.x]**.
- **Windows issues**: older versions hit "No prebuilt binaries found" for new Electron ABIs [7], which v13 should remove. node-gyp source builds break on paths with spaces or `%`/`$` [6]. **This project's path `POS SYSTEM` contains a space**, which is another reason never to fall back to source builds. If a source build is ever needed, it requires the VS Build Tools and Python [6].
- **Code signing**: the shipped `.node` is a DLL from the npm package. It is probably unsigned by its publisher **[UNVERIFIED]**. Smart App Control can block unsigned loaded files and break "the functionality that depends on the file" [17]. Sign `.node` files ourselves (electron-builder `win.signExts` **[UNVERIFIED option name for 26.x]**) and test in SPK-13.
- **Electron 43+ on Linux** needs glibc 2.41+ for better-sqlite3 assets [3]. This does not affect Windows R1, but note it for a future Linux store host.

**node:sqlite (built in)**: In the Node v26.15 docs it is **Stability 1.2, Release candidate**. It has been unflagged since v22.13/v23.4 but is "still experimental". The API was renamed (`DatabaseSync` is now a deprecated alias of `Database`), and it has `sqlite.backup()` [11]. Electron 45 ships Node 24.22, where the API surface may differ from the v26 docs **[UNVERIFIED for Electron 45]**. Verdict: it is attractive later because it has zero native-module risk, but R1 should not depend on a release-candidate API that is still being renamed. Keep the DB behind a small repository/port interface so that a later swap stays cheap.

**Durability settings (recommended R1 profile)**:
- `journal_mode=WAL` with **`synchronous=FULL`**. SQLite says that in WAL mode, FULL "is atomic, consistent, isolated, and durable (ACID)". With NORMAL, "WAL mode does lose durability. A transaction committed … might roll back following a power loss or system crash" [12]. A POS must not lose a sale the cashier saw as committed and printed, and PH stores see brownouts, so the extra fsync per commit is worth it. Check its cost on low-end HDD/eMMC PCs in SPK-03.
- Also set `foreign_keys=ON` and a `busy_timeout`. Use one writer connection, and use `db.transaction()` for every command. Transactions cannot be async, and nested calls become savepoints [13].
- WAL must stay on a local disk. **Never put the DB on an SMB share.** This supports ADR-0005 (a LAN host service, not file sharing) [23].
- **Online backup**: better-sqlite3 `db.backup(dest, {progress})` returns a promise and copies 100 pages per event-loop tick. Writes from the same connection are included. Writes from *another* connection force a restart, so run backups on the single writer connection [13]. **`VACUUM INTO 'file'`** produces a compacted, consistent snapshot, and the output is fsynced when `synchronous` is NORMAL or FULL. An interrupted run can leave a corrupt output, and the target file must not exist [14]. The backup API uses less CPU and is incremental [14]. Recommendation: use `db.backup()` for scheduled backups, use `VACUUM INTO` for "export a compact copy to USB", and always back up to a temp name, check it, then rename.
- **integrity_check** checks structure, UNIQUE, CHECK and NOT NULL, and index content, but not FKs (that needs `foreign_key_check`). `quick_check` is O(N) and skips the UNIQUE and index-content checks [12]. Run `quick_check` at startup, and run `integrity_check` plus `foreign_key_check` on every backup copy and before each migration.

## 3. Where the DB runs, and the Electron security baseline

**Process placement**: better-sqlite3 is synchronous, so any slow query blocks its thread. Blocking the Electron main process freezes window management and all IPC [15]. The options are:

| Option | Pros | Cons |
|---|---|---|
| Main process | Simplest, with the fewest moving parts | A long report or backup stalls every window and IPC |
| `worker_threads` in main | In-process, cheap messaging | Native addon in a worker. better-sqlite3 13.0.2 fixed "process aborts when worker threads terminate" [3], a sign of past fragility |
| **`utilityProcess.fork()`** | A separate OS process with Node, reached over `MessagePortMain`. Crash isolation through `exit`/`error` events, and named in `app.getAppMetrics` via `serviceName` [16] | A 2023 report of better-sqlite3 crashing immediately in a utility process [15b]. One more IPC hop |

**Recommendation**: host the **domain service plus DB in a `utilityProcess`**. Main only creates windows, brokers a `MessagePort` to the renderer, and talks to devices that need Electron APIs. This matches the "same commands, future LAN host" goal, because the utility entry is plain Node and can later run headless under Node 24. Fallback if SPK-05 fails: run the DB in main, keep queries short, and move reports and backups to a worker. Use `RunAsNode` fuse off with utilityProcess. The Electron fuses doc recommends exactly that combination [18].

**Security baseline** (Electron checklist [17a]):
- Use `contextIsolation: true` (default since 12), `sandbox: true` (default since 20) and `nodeIntegration: false` (default since 5). Don't override any of them. The preload exposes a **narrow, typed `contextBridge` API** (command names plus zod-validated payloads), never `ipcRenderer` itself.
- **Validate the IPC sender** on every handler: check `event.senderFrame` origin against an allowlist, not a URL prefix [17a].
- Serve the UI from a **custom protocol** (`app://`) instead of `file://` (checklist item 18), so the `GrantFileProtocolExtraPrivileges` fuse can be turned off [18].
- Apply a **CSP** with `default-src 'self'; script-src 'self'; object-src 'none'`, as a header via `webRequest.onHeadersReceived` or the protocol handler, with a meta tag as fallback [17a].
- **Navigation**: `will-navigate` gets `preventDefault()` unless the origin matches. `setWindowOpenHandler` returns `{action:'deny'}`. `shell.openExternal` is used only with vetted URLs. Deny all session permission requests [17a].
- **Fuses** [18]: `RunAsNode` off, `EnableNodeOptionsEnvironmentVariable` off, `EnableNodeCliInspectArguments` off, `EnableEmbeddedAsarIntegrityValidation` on (supported on Windows), `OnlyLoadAppFromAsar` on, `GrantFileProtocolExtraPrivileges` off, `EnableCookieEncryption` on (one-way). Apply them with `@electron/fuses` in an electron-builder `afterPack` hook, or with electron-builder's own fuse config **[UNVERIFIED in 26.x docs]**. ASAR integrity combined with an unpacked `.node` has to be tested (SPK-15).
- Keep Electron current (checklist item 16), which ties back to the upgrade cadence in §1.

## 4. Receipt printing (58/80 mm ESC/POS)

**Printers in scope**: Xprinter XP-58/XP-80 series, Epson TM-T82/TM-T82X, Rongta, and generic "POS-58/POS-80" clones. Most are ESC/POS over USB through a vendor Windows driver, and some also have LAN/serial. Exact model suffixes matter: the wrong XP-80 vs XP-80C driver can show "Offline" [24, low-quality source]. Vendor drivers come from the manufacturer's site, for example Xprinter [24b].

**Transport options**

| Path | How | Pros | Cons |
|---|---|---|---|
| **A. Spooler RAW** (recommended) | `OpenPrinter` → `StartDocPrinter` (`DOC_INFO_1.pDatatype="RAW"`) → `WritePrinter` → `EndDocPrinter` [19] | Uses the installed Windows printer by name, works for USB/LAN/serial alike, jobs are visible in the queue, and the merchant's familiar setup stays as it is | Needs a Win32 call from Node (see below). Status (paper-out) is mostly opaque. XPS/v4-class drivers may need a different datatype **[UNVERIFIED]** |
| B. Direct network | TCP 9100 | Pure JS (`net`), bidirectional (DLE EOT status) | Only LAN printers, and IP/DHCP is fragile in small stores |
| C. Direct USB/serial | `usb` 3.3.1 (libusb) / `serialport` 13.0.0 | Real-time status | Native modules, WinUSB driver swaps (Zadig) conflict with the vendor driver, so this is a heavy support burden |
| D. `webContents.print({silent, deviceName})` with HTML | GDI through the vendor driver | Rich layout, any glyph (₱) | Driver paper sizes, margins and page length vary by clone, it is slower, and drawer kick depends on driver settings **[UNVERIFIED per model]** |

**Win32 RAW from Node**: there is no well-maintained pure-JS option. Candidates:
- **koffi 3.5.0** (2026-12-09) is an FFI that can call `winspool.drv` directly. It is a native N-API module that ships prebuilds, so the risk is the same class as better-sqlite3 [25].
- **@printers/printers 2.0.2** is a Rust/N-API library with `printBytes()`. It is very small (21 stars) and its RAW datatype is undocumented [26].
- A **tiny signed helper EXE** (C#/.NET or C) invoked over stdin. It has no Node native module, but there is an extra binary to sign and ship.
- Legacy bindings (`@thiagoelg/node-printer` 0.6.2, 2022; `electron-printer` 0.0.5, 2022; `@grandchef/node-printer` 0.8.0, 2024) are unmaintained ABI-specific addons. **Avoid them.**

Recommendation: koffi→winspool behind a `PrinterPort` interface, with the helper EXE as fallback. Both are compared in SPK-06.

**Command encoding (pure JS, no native code)**:
- **@point-of-sale/receipt-printer-encoder 4.0.1** (2026-09, MIT). Covers ESC/POS, StarLine and StarPRNT, text, barcodes, QR and images, with raster or column image modes, `printerModel` profiles including generic `pos-5890`/`pos-8360` for unbranded clones, and `columns` 32/35 (58 mm) or 42/44/48 (80 mm). Its deps are pure JS (canvas-dither, codepage-encoder) [20]. **Preferred.**
- **node-thermal-printer 4.6.1** (2026-08). Supports Epson/Star/etc. and `openCashDrawer()` with about 40 character sets. Its `printer:NAME` transport depends on the legacy `printer`/`electron-printer` native addons, so use it, if at all, only as an encoder over TCP [27].
- `escpos` 3.0.0-alpha.6 (2022) and `@node-escpos/core` 0.6.0 (2024) are stale.

**Cash drawer**: kick it through the printer's RJ11/RJ12 "cashbox" port with ESC/POS `ESC p m t1 t2` (`1B 70 00 19 FA` is the common default, pin 2) inside the same RAW job or as its own job [28 **(Epson page returned 403; [UNVERIFIED])**]. The XP-80T manual shows a cashbox port [24c]. Some vendor drivers also have an "open drawer before/after print" option. Disable it so the drawer opens only on cash tender, which keeps the drawer audit trail honest.

**Code pages and ₱ (U+20B1)**: ESC/POS selects a single-byte table with `ESC t n` (for example PC437, PC850, WPC1252), and support "may differ depending on printer models" [28b]. **No standard ESC/POS code page found contains ₱** [28b], so this is **[UNVERIFIED per model]**. Fallbacks in order of preference:
1. Print `PHP`/`P` text in the amount columns and keep ₱ only as an image in the header. Check whether the PH invoice rules allow this under CR-11.
2. A user-defined character (`ESC &` / `ESC %`) for the ₱ glyph **[UNVERIFIED on XP/Rongta clones]**.
3. Render the whole receipt as a raster image, which gives any glyph or font but is slower and uses more data.

Epson TM-T82X and newer Epsons may also offer UTF-8/Unicode modes **[UNVERIFIED]**. Test in SPK-08.

**Printer status**: through the spooler, paper-out/offline detection is unreliable, so treat printing as "submitted, not guaranteed". That matches RI-08 (persisted print intent, identifiable reprint). Windows note: Microsoft stopped publishing new printer drivers to Windows Update on 2026-01-15, has ranked the IPP inbox class driver first since 2026-07-01, and will allow only security updates to third-party drivers from 2027-07-01. Existing vendor drivers still install from the vendor package [29]. Windows Protected Print Mode, if enabled, blocks third-party drivers entirely [29b]. **Risk**: an ESC/POS USB printer with no IPP class support depends on the vendor driver staying installable. The "Generic / Text Only" inbox driver with a RAW job is a possible fallback **[UNVERIFIED]**, and SPK-06 tests it.

## 5. Barcode scanners and scales

- **HID keyboard wedge**: the scanner types the code as keystrokes, usually with an **Enter** (sometimes Tab) suffix, configured by programming barcodes in the manual. The suffix is the primary end-of-scan signal, but code must not depend on it alone, because some units ship without it [30].
- **Telling scan from typing**: inter-key timing is a heuristic. Libraries default to about 30 ms average per char and a minimum length of 6, and others quote <10–50 ms [30]. Plan: a global `keydown` capture in the renderer buffers keys. A burst with ≥6 chars and ≤30–50 ms average gap that ends in the suffix is a scan and goes to "add item by code", wherever focus is. Slower input passes through to the focused field. Initialize the first-key timestamp, use `event.key`, not keyCode, and make the thresholds configurable per till [30]. Check whether a prefix character can be programmed on the chosen scanner, since it makes detection unambiguous.
- **Symbologies**: EAN-13 (the dominant PH retail code), UPC-A (12 digits, normalise to EAN-13 by left-padding 0), EAN-8, and Code 128 for store-printed labels. Validate the GS1 mod-10 check digit for EAN/UPC before lookup, but store the code as a string and never as a number, because leading zeros matter. Store-internal and variable-measure codes use GS1 prefixes 20–29 (restricted circulation) **[UNVERIFIED for PH GS1 allocation; confirm with GS1 Philippines]**.
- **Keyboard layout**: wedge scanners assume a US layout. Non-US layouts or IME can corrupt characters, which SPK-11 checks.
- **Scales (brief)**: R1 should support **price/weight-embedded barcodes** printed by a label scale (prefix 2x), which needs no device integration. Direct RS-232/USB-serial scale protocols are vendor-specific, need `serialport` (a native module), and are deferred.

## 6. Installer, data location, signing, updates

- **NSIS via electron-builder** [8]: defaults are `oneClick: true` and `perMachine: false`. For ADR-0003 use an **assisted installer (`oneClick:false`) with `perMachine:true`**, which installs to Program Files and elevates once. `deleteAppDataOnUninstall` (default false, one-click only) affects the Electron `userData` folder, not `%PROGRAMDATA%`. Business data under `%PROGRAMDATA%\PHRetailPOS\` therefore survives uninstall by design. Create it and its ACL (`Users:Modify`) from an `include` script (`build/installer.nsh`), not by replacing `script`, which "disables automatic uninstaller generation and signing" [8].
- **Offline**: use the plain `nsis` target, which bundles the payload. `nsis-web` downloads the payload at install time [8], so it is not acceptable here. Expected size is about 80–150 MB for an Electron x64 app **[UNVERIFIED estimate; SPK-12 measures it]**.
- **%APPDATA% vs %PROGRAMDATA%**: Electron's `app.getPath('userData')` is per Windows user (`%APPDATA%\<app>`), so on a till shared by several accounts each user would get their own DB. `%PROGRAMDATA%` is machine-wide but needs an explicit ACL. Keep only UI preferences in `userData`.
- **Code signing (2026)**:
  - **Azure Artifact Signing** (formerly Trusted Signing, GA in January 2026) is the cheapest route, but public-trust certificates are available only to **organizations in the US, Canada, EU and UK and individuals in the US/Canada**, and it needs a paid Azure subscription [31]. A PH-based publisher is **not eligible** unless it has an entity in those regions **[inference]**.
  - **OV or EV certificate from a CA**: the key must live on an HSM, token or cloud signing service (FIPS 140-2 L2 / CC EAL4+) [32]. Since 2024, **EV no longer grants instant SmartScreen reputation**, and Microsoft treats OV and EV the same [9]. Since 2026-03-01 certificates are capped at **460 days** (CSC-31), so plan for yearly renewal [33].
  - Electron's own docs still say Microsoft "requires" EV since June 2023 [32], which conflicts with electron-builder's docs [9]. The June 2023 change was the hardware-key requirement **[UNVERIFIED reading]**.
  - **Smart App Control** on Win11 blocks unsigned or invalid-signature apps. Signed but low-reputation apps can also be blocked, there is no per-app allow, and unsigned DLLs lose their functionality [17]. Signing every PE file, `.node` files included, is mandatory for a clean Win11 install.
  - SmartScreen/SAC behaviour on an offline till (no cloud lookup) is **[UNVERIFIED]**, so SPK-13 tests it.
  - Build: v26 uses `win.azureSignOptions` or `win.signtoolOptions`, while v27 moves to `win.sign.type: signtool|hsm|azure` [9]. Pin the major and read the matching docs.
- **Updates**: R1 is offline, so updates are **manual**: run the newer signed NSIS installer over the old one, and the app migrates on first start after a verified pre-migration backup. electron-updater supports NSIS only, offers `checkForUpdates`/`downloadUpdate`/`quitAndInstall`, verifies the Authenticode signature against `publisherName`, and does blockmap differential downloads. Its feeds are HTTP(S) providers (generic, GitHub, S3, …), and plain HTTP is rejected unless `allowInsecureFeed` is set [10]. Local or USB feeds would need a custom `Provider` or a localhost server **[UNVERIFIED feasibility]**. Defer electron-updater until a connected channel exists, but keep `publisherName` stable from day one.

## 7. Alternatives (only the points that matter here)

| Point | Electron (baseline) | Tauri 2 (`@tauri-apps/cli` 2.13.0, 2026-11-28) | .NET 10 LTS (EOS 2028-11-14) WPF / WinUI / Avalonia [34] |
|---|---|---|---|
| Native printing | JS encoder + koffi/helper EXE for winspool | Rust `windows` crate → winspool, clean and no Node addon. Needs Rust skill | Easiest: P/Invoke `WritePrinter` is a well-known pattern, and serial/USB are first-class |
| SQLite | better-sqlite3 (N-API prebuild) | `@tauri-apps/plugin-sql` 2.7.0 (sqlx) or rusqlite. Domain logic in Rust or JS-over-IPC | Microsoft.Data.Sqlite, mature |
| Installer | NSIS of about 80–150 MB **[est.]**, bundles Chromium, so rendering is identical everywhere | NSIS/MSI, small app. WebView2 modes: `offlineInstaller` +~127 MB, `fixedRuntime` +~180 MB [35] | MSI/MSIX/NSIS. A self-contained install is large, a framework-dependent one needs the runtime installed offline |
| WebView2 offline | n/a (own Chromium) | Preinstalled on Win10 (April 2018+) and Win11 [35]. The Evergreen runtime on a never-online till stays at its image version, so CSS/JS behaviour varies per till **[UNVERIFIED drift risk]**. `fixedRuntime` removes the drift but the team then owns security patching | WebView2 only if used |
| Team skill | TS/React end to end, with domain code reusable in a Node LAN host | Rust for anything native, and the domain must live in TS (portable) or Rust | C#/XAML is a different skill set, and WPF is Windows-only |

**Verdict**: Tauri 2 is the credible alternative because of the smaller installer and no Node native module. It loses on offline WebView2 version control and on adding Rust to the team. .NET/WPF wins on printing and device I/O but discards the React/TS skill set and the "same TS domain in a Node LAN host" goal.

## 8. Recommendation, risks, spikes

**Recommendation**: **keep the baseline**, with these pins and changes:
- Electron **45.x** for development. Re-qualify on whatever major is current at R1 code freeze (46 or 47), because 45 reaches EOL about 2027-04-27.
- electron-vite 6.0.0, Vite 8.4.x, React 19.3.x, Tailwind 4.3.x plus owned shadcn/ui, and zod 4.6.x.
- TypeScript 7.0.x for `tsc --noEmit`, plus `typescript6` for lint tooling until TS 7.1.
- better-sqlite3 **13.2.0**: prebuild only, no rebuild, asar-unpacked, all `.node` files signed. WAL + `synchronous=FULL`, one writer connection in a **utilityProcess**.
- electron-builder **26.18.x**: assisted per-machine NSIS, offline target, fuses applied in `afterPack`.
- Printing: receipt-printer-encoder plus a spooler RAW port (koffi or helper EXE).
- Updates: a manual signed installer.

**Key risks**

| ID | Risk | Mitigation |
|---|---|---|
| R-1 | better-sqlite3 13's N-API prebuild has an Electron-specific failure (it is only "theoretically" supported), or a stray rebuild shadows it | SPK-01/02. Pin the exact version. Fallback is a pinned v12 with `@electron/rebuild` in CI |
| R-2 | The ₱ glyph is not printable on target printers | SPK-08, with text or raster fallbacks decided with the fiscal workstream (CR-11) |
| R-3 | Vendor ESC/POS drivers become hard to install (Microsoft driver end of servicing, WPP) | Qualify on the "Generic/Text Only" + RAW path and the network-printer path (SPK-06) |
| R-4 | No affordable signing route for a PH publisher (Artifact Signing ineligible), and SAC blocks unsigned files | Budget an OV certificate with cloud HSM signing and yearly renewal (460 days). SPK-13 |
| R-5 | Electron EOL cadence (16-week majors) burdens a small team | Upgrade drill (SPK-02) and a release-train calendar |
| R-6 | WAL + FULL fsync latency on low-end tills | Measure in SPK-03 and keep commits small. NORMAL is **not** an acceptable fallback for sales |
| R-7 | utilityProcess + native addon instability | SPK-05, with fallback to the main process plus a worker for reports |
| R-8 | TS 7 lacks an API for tooling | Run `typescript6` side by side |
| R-9 | Out of scope but release-gating: PH BIR registration of the POS (UD-02) may impose receipt-format or software requirements that affect the printer design | Tracked in the product plan, and no compliance is claimed here |

**Architecture spikes** (each runs on a clean **Windows 11 x64** VM or real till, offline unless stated)

| ID | Question | Method | Pass criteria |
|---|---|---|---|
| SPK-01 | Does better-sqlite3 13.2.0 load in a packaged, signed NSIS build with no build tools present? | Minimal Electron 45 app, electron-builder 26.18, `npmRebuild:false`, `asarUnpack`. Install per-machine to a path with spaces on a clean VM with no VS/Python. Open the DB in main and in utilityProcess. Log which `.node` path loaded | Opens, writes and reads in both processes. It loads `prebuilds/win32-x64.node`, and no `build/Release` exists in the package |
| SPK-02 | Does the same binary survive an Electron major upgrade? | Rebuild the SPK-01 app on Electron 46 beta and the next stable without touching better-sqlite3 | Same pass as SPK-01 with no rebuild step. Upgrade effort logged in hours |
| SPK-03 | Is a committed sale durable across a crash or power loss, and what does FULL cost? | A loop committing sale transactions. (a) `taskkill /F` the utility process, (b) hard power-off the VM (and one real till) mid-loop, 50 runs each, under FULL and NORMAL. Measure commit p50/p95 on HDD/eMMC | FULL: zero acknowledged sales lost, `integrity_check`=ok and `foreign_key_check` empty in every run. p95 commit < 50 ms **[target to confirm]** |
| SPK-04 | Are backups consistent under load, and is restore verified? | `db.backup()` during continuous writes, and `VACUUM INTO` to USB, with the USB pulled mid-run. Restore into a fresh install | Backups pass `integrity_check`. A pulled USB never leaves a "valid"-named partial file. Restore drill under 5 min for a 1M-row DB |
| SPK-05 | utilityProcess vs main: does the UI stay responsive? | Run a 100k-line sales report and a backup while scanning items at 5 scans/s. Measure IPC round-trip and renderer frame drops. Kill the utility process and observe recovery | Scan-to-cart < 100 ms p95 during the report. Utility restart with the UI showing a clear "reconnecting" state and no lost committed data |
| SPK-06 | Does raw ESC/POS through the spooler work on real hardware? | Encode with receipt-printer-encoder. Send RAW via (a) koffi→winspool, (b) a signed helper EXE, to a real **XP-80** and a **POS-58** clone on vendor drivers, plus "Generic / Text Only" | Correct text, cut and barcode/QR on both. Job accepted in < 1 s. Pick (a) or (b) on reliability and signing effort |
| SPK-07 | Does the cash drawer open via the printer port, and only when it should? | `ESC p` in a RAW job on XP-80 and TM-T82X with driver drawer options off. Print 50 non-cash receipts | The drawer opens on every kick command and never on a print without one |
| SPK-08 | Can the ₱ sign be printed? | Per printer: try code pages (PC437/858/1252/…), UTF-8 mode if offered, a user-defined char, and raster. Time a 30-line receipt in each mode | A documented working method per model. Raster receipt < 3 s if used |
| SPK-09 | Is HTML `webContents.print` a viable fallback? | Silent print of a 58/80 mm HTML receipt to the same printers | Layout fits the width, there is no blank tail over 2 cm, and the time is recorded. Otherwise mark it "not supported" |
| SPK-10 | What printer status can we detect? | Paper-out, cover open and unplugged, observed via spooler job/printer status and (network printer) DLE EOT | A documented matrix. The UI never claims "printed" without evidence, which feeds RI-08 |
| SPK-11 | Is scan detection reliable? | Three wedge scanners (cheap, mid-range, 2D), each with and without an Enter suffix. Fast human typing, a non-US layout, and focus in a search box or modal | 0 misclassified out of 500 scans and 200 typed codes. EAN-13/UPC-A/Code128 parsed with check digits verified |
| SPK-12 | Does the offline installer lifecycle preserve data? | Per-machine install, run as a standard user, upgrade over it, uninstall, reinstall. Silent `/S` install | Size recorded. `%PROGRAMDATA%` data and ACL intact after upgrade and uninstall. A standard user can sell without admin rights |
| SPK-13 | Will signing get past SmartScreen and Smart App Control? | Sign the EXE, DLL and `.node` files with an OV cert from cloud HSM. Install from USB and from a download, with SAC on and off, online and offline | No SAC block. CodeIntegrity events 3076/3077 absent. The remaining SmartScreen prompts are documented |
| SPK-14 | Does the manual update path work, including migrations? | Install vN with data, then run the vN+1 installer. It runs a pre-migration backup plus SQL migration. Simulate a migration failure | Data migrated, or a failure leaves vN data restorable with a clear message |
| SPK-15 | Does the security baseline hold with the native module? | Flip the §3 fuses with asar integrity on. Apply the CSP and navigation blocks. Try `ELECTRON_RUN_AS_NODE`, `--inspect`, and a tampered asar | The app runs and the DB loads. All three attacks fail, and there are no CSP violations in normal use |
| SPK-16 | Is the domain/DB layer Electron-free? | Run the same command handlers and migrations under plain Node 24 against a copy of the DB | Identical results. No `electron` import anywhere in domain or DB packages |

---

## Sources

[1] Electron release schedule: https://releases.electronjs.org/schedule
[2] Electron timelines and support policy: https://www.electronjs.org/docs/latest/tutorial/electron-timelines
[3] better-sqlite3 releases (v13.0.0, v13.0.2, v13.1.0, v13.2.0, v12.12.0): https://github.com/WiseLibs/better-sqlite3/releases ; https://github.com/WiseLibs/better-sqlite3/releases/tag/v13.0.0
[4] better-sqlite3 13.2.0 package contents and package.json: https://app.unpkg.com/better-sqlite3@13.2.0/files/prebuilds ; https://app.unpkg.com/better-sqlite3@13.2.0/files/package.json
[5] better-sqlite3 binding loader: https://app.unpkg.com/better-sqlite3@13.2.0/files/lib/binding.js
[6] better-sqlite3 troubleshooting: https://github.com/WiseLibs/better-sqlite3/blob/master/docs/troubleshooting.md ; Electron native modules: https://www.electronjs.org/docs/latest/tutorial/using-native-node-modules
[7] Prebuild-missing reports: https://github.com/electron-userland/electron-builder/issues/5317 ; https://github.com/WiseLibs/better-sqlite3/issues/1111
[8] electron-builder NSIS: https://www.electron.build/docs/nsis
[9] electron-builder Windows signing (v27 docs): https://www.electron.build/docs/features/code-signing/code-signing-win ; v26: https://www.electron.build/v26/docs/features/code-signing/code-signing-win
[10] electron-builder auto update: https://www.electron.build/docs/features/auto-update
[11] Node.js `node:sqlite` (v26.15 docs): https://nodejs.org/api/sqlite.html
[12] SQLite PRAGMA (synchronous, integrity_check, quick_check): https://www.sqlite.org/pragma.html
[13] better-sqlite3 API: https://github.com/WiseLibs/better-sqlite3/blob/master/docs/api.md
[14] SQLite VACUUM INTO: https://www.sqlite.org/lang_vacuum.html ; backup API: https://www.sqlite.org/backup.html
[15] Blocking Electron's main process: https://medium.com/actualbudget/the-horror-of-blocking-electrons-main-process-351bf11a763c ; [15b] utility process crash report: https://github.com/WiseLibs/better-sqlite3/issues/1044
[16] Electron utilityProcess: https://www.electronjs.org/docs/latest/api/utility-process
[17] Smart App Control FAQ: https://support.microsoft.com/windows/smart-app-control-faq-285ea03d-fa88-4d56-882e-6698afdb7003 ; blocked part of an app: https://support.microsoft.com/en-US/Windows/Security/Threat-Malware-Protection/smart-app-control-has-blocked-part-of-this-app ; [17a] Electron security checklist: https://www.electronjs.org/docs/latest/tutorial/security
[18] Electron fuses: https://www.electronjs.org/docs/latest/tutorial/fuses
[19] Win32 send raw data to a printer: https://learn.microsoft.com/en-us/windows/win32/printdocs/sending-data-directly-to-a-printer
[20] ReceiptPrinterEncoder: https://github.com/NielsLeenheer/ReceiptPrinterEncoder ; configuration: https://github.com/NielsLeenheer/ReceiptPrinterEncoder/blob/main/documentation/configuration.md
[21] TypeScript 7.0: https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/ ; https://infoq.com/news/2026/08/typescript-7-released/
[22] shadcn/ui Tailwind v4: https://ui.shadcn.com/docs/tailwind-v4 (not fetched in this session) **[UNVERIFIED current wording]**
[23] SQLite WAL (no network filesystems): https://www.sqlite.org/wal.html (not re-fetched in this session; long-standing documented limitation)
[24] XP-80 driver/model notes (low-quality source): https://www.accio.com/business/xp-80-printer-driver ; [24b] Xprinter downloads: https://www.xprinter.net/Download_Details/3.html ; [24c] XP-80T manual: https://manuals.plus/ae/1005006840650581
[25] koffi: https://github.com/Koromix/koffi (npm 3.5.0, 2026-12-09)
[26] @printers/printers: https://github.com/esimkowitz/printers-js
[27] node-thermal-printer: https://github.com/Klemen1337/node-thermal-printer
[28] Epson ESC p (returned HTTP 403 to fetch): https://download4.epson.biz/sec_pubs/pos/reference_en/escpos/esc_lp.html ; [28b] Epson character code tables (403 to fetch; summarised via search results): https://download4.epson.biz/sec_pubs/pos/reference_en/charcode/index.html ; escpos-php text-encoding notes: https://github-wiki-see.page/m/mike42/escpos-php/wiki/Text-encoding
[29] Microsoft end-of-servicing plan for third-party printer drivers: https://learn.microsoft.com/en-us/windows-hardware/drivers/print/end-of-servicing-plan-for-third-party-printer-drivers-on-windows ; [29b] Windows Protected Print Mode: https://www.bleepingcomputer.com/news/microsoft/microsoft-unveils-new-more-secure-windows-protected-print-mode/amp/
[30] Scanner detection: https://www.npmjs.com/package/onscan.js ; https://npmjs.com/package/js-scanner-detection ; https://forum.inductiveautomation.com/t/barcode-scanner-vs-the-keyboard/2825
[31] Azure Artifact Signing quickstart, FAQ and GA: https://learn.microsoft.com/azure/artifact-signing/quickstart ; https://learn.microsoft.com/en-us/azure/artifact-signing/faq ; https://techcommunity.microsoft.com/blog/microsoft-security-blog/-/4482789
[32] Electron code signing: https://www.electronjs.org/docs/latest/tutorial/code-signing
[33] CA/B Forum CSC-31 (460 days): https://cabforum.org/2025/11/17/ballot-csc-31-maximum-validity-reduction ; https://knowledge.digicert.com/alerts/code-signing-certificates-459-day-validity
[34] .NET support policy: https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core
[35] Tauri 2 Windows installer and WebView2 modes: https://v2.tauri.app/distribute/windows-installer/
