# SPK-15: fuses, ASAR integrity, CSP and navigation lockdown with an unpacked `.node` (task T003)

**Status**: PASS on the dev PC (2026-12-10) against the packaged build, **with two design amendments**. A repeat on the clean VMs is still open.

## Configuration
electron-builder `electronFuses`: `runAsNode:false`, `enableNodeOptionsEnvironmentVariable:false`, `enableNodeCliInspectArguments:false`, `enableEmbeddedAsarIntegrityValidation:true`, `onlyLoadAppFromAsar:true`, `grantFileProtocolExtraPrivileges:false`, `enableCookieEncryption:true`. electron-builder also writes the asar integrity resource into the exe. Renderer: `contextIsolation`, `sandbox`, no `nodeIntegration`, DevTools off when packaged, `will-navigate` blocked, `setWindowOpenHandler` deny, webview blocked, all permission requests denied, and every request outside `app://bundle/` cancelled.

## Attack results (`spikes/stack-core/tools/attack.js`, packaged exe)
| Attack | Expected | Result |
|---|---|---|
| `ELECTRON_RUN_AS_NODE=1 exe -e "<write marker>"` | Not a Node runtime | ✅ PASS: no marker |
| `NODE_OPTIONS=--require evil.js` | evil.js not run | ✅ PASS |
| `--inspect=19229` | No debugger port | ✅ PASS: port never opened |
| `--remote-debugging-port=19230` (Chromium switch, **not** covered by any fuse) | App refuses | ✅ PASS with residual risk: the app exits with code 3 within ~0.2–0.9 s, but **Chromium opens the port before app code runs** |
| One byte changed in `app.asar` | App will not start | ✅ PASS: "ASAR Integrity Violation", exit 1, no results |
| Bytes appended to the unpacked `win32-x64.node` (outside asar integrity) | App refuses before loading it | ✅ PASS: exit 4, "native module hash mismatch", DB never opened |
| Normal use | 0 CSP violations | ✅ 0 |
| Probes: inline script, `eval`, remote `fetch`, remote image, `window.open`, navigation to https | All blocked | ✅ all blocked or denied; URL unchanged; renderer has no `require`/`process`/`module` |

Raw: [raw/spk-15-attacks.json](raw/spk-15-attacks.json) (unpacked build) and [raw/spk-15-attacks-installed.json](raw/spk-15-attacks-installed.json) (installed in Program Files: all 7 PASS). In the installed location a standard user cannot modify `app.asar` or the `.node` at all (see spk-01).

## Design amendments
1. **The UI must be served from a custom privileged scheme (`app://bundle/…`), not `file://`.** With `grantFileProtocolExtraPrivileges:false` the packaged app could not load `index.html` from the asar (`ERR_FILE_NOT_FOUND`). The `protocol.handle` handler also sends CSP as a real response header (so `frame-ancestors` applies), sets `nosniff`, and rejects path traversal.
2. **Unpacked native files are outside ASAR integrity.** At build time, write a sha256 manifest of every unpacked `.node` into the asar (which is integrity-checked). Verify it at startup before `require`. Authenticode-sign the `.node` files as well (ADR-0001 signing row).
3. At startup, refuse to run when `remote-debugging-port`/`remote-debugging-pipe` is present. **Residual risk** (sub-second open port) is accepted: it needs someone already able to launch programs as the till user. Further mitigations: cashiers use standard Windows accounts, and Smart App Control/WDAC is optional.
4. Minor: `webContents.isLoading()` was still `true` after `loadFile()` resolved. Do not gate IPC set-up on it.
