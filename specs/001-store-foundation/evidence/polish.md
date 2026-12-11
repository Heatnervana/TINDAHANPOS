# Phase 11 (Polish): evidence

Date: 2026-12-11, dev PC. What is still open needs the ENV-A/ENV-B virtual machines, real testers, a screen reader or a new dev dependency (listed at the end).

## T069a Message catalogue (FR-061): done
- `apps/desktop/src/renderer/messages/en.ts`: one entry for **every** rejection code in `packages/contracts/src/errors.ts`, each as *what happened* plus *what to do*. The type is a mapped type over `ErrorCode`, so a new code fails the typecheck until it has a message. `errorText` (lib/pos.ts) now only re-exports it: the service's developer text (`error.message`) is never shown. Before, 11 codes fell through to it (VALIDATION, UNKNOWN_COMMAND, OP_ID_CONFLICT, STALE_VERSION, PAYLOAD_TOO_LARGE, NOT_ALLOWED_IN_MODE, NOT_TRAINING, LAST_OWNER, DEST_UNWRITABLE, DEST_FULL, VERIFY_FAILED).
- A field named in `details.field` is said in words ("The piece price is not right."); a raw path such as `lines.3.unit` is never shown (ProductForm used to append it).
- `messages/en.test.ts`, **written first** (red: module missing), then **51 passed**: exact set of codes; for every code, with and without sample details: both parts present, end in a full stop, no technical words or code-like text, the developer text never leaks; details filled in (wait time, product name, shift owner and time, peso total); the wording the e2e tests rely on is unchanged.
- One e2e regression found and fixed: the backup test looks for "cannot write there"; the first catalogue text said "cannot write the file there". The original wording is back.
- Also (review a11y-1): the shared field rules `displayName` and `password` had Zod's default text ("Too small: expected string to have >=1 characters"). They now say "Enter a name", "At most 60 characters", "At most 128 characters", and the fields have `maxLength`. Test in `packages/contracts/test/commands.test.ts` ("field rules shown to people have plain messages"), **red first** (2 failures), then green.

## T073 Independent review (security): done
Workflow `s1-polish-review` (5 read-only reviewers, each followed by an adversarial verifier). Security lenses: Electron main/preload/IPC, authentication and sessions, overrides and permissions, recovery/backup/diagnostics/files. Threat model as in ADR-0003: one shared offline PC, untrusted renderer, roles cashier/manager/owner.

| ID | Finding | Verdict | Resolution |
|---|---|---|---|
| electron-ipc-1 | Electron's default menu stays active in the packaged app: Ctrl+R reloads (and signs the window out), Ctrl+W closes the POS, Help opens a web browser | Confirmed, low | **Fixed**: `Menu.setApplicationMenu(null)`. e2e `s1-shell.spec.ts` (no menu; Ctrl+R does nothing), **red first** |
| electron-ipc-2 | A crashed or killed renderer leaves a blank window until the app is restarted | Confirmed, low | **Fixed**: `render-process-gone` reloads the window (at most 3 times a minute, then a message). e2e `s1-shell.spec.ts`. The first red run was not valid (Playwright's page object never recovers after a crash); the test now reads the page through the main process, and it was shown **red with the reload removed** and green with it |
| auth-1 | The sign-in delay and the recovery-code delay use the wall clock: a clock set back stretches a 30 s wait to a day; a clock set forward skips it | Confirmed, low | **Fixed for the clock set back**: the wait is capped at the delay the failures earned and the stored deadline is cut (`waitLeft`). Tests in `auth.test.ts` and `recovery.test.ts`, **red first** (86,430 s). **Not done**: a monotonic deadline against the clock set forward. The verifier noted that daily use runs as a standard Windows user, who cannot change the clock, and that ADR-0003 already accepts that anyone who can copy `store.db` can guess offline. Left for the owner |
| recovery-2 | While locked out, each refused sign-in or recovery attempt writes an append-only audit row with no hashing cost, so anyone at the sign-in screen can grow the audit table until the disk guard stops sales | Confirmed, low | **Fixed**: one audit row per lockout (`firstRefusalOfLockout`), again after a restart. Tests in `auth.test.ts` and `recovery.test.ts` (50 refused tries → 1 row), **red first** (50 rows) |
| override-1 | Approver's role checked only when the approval is issued | Rejected | Documented design (contracts/commands.md); approvals last 60 s |
| override-2 | opId replay returns a stored result without a session check | Rejected | Deliberate and in the contract; needs the identical request; results hold no secrets |
| override-3 | The audit does not record which filter an override let a cashier see | Rejected | FR-026/AC-301 fields are all recorded |
| override-4 | No triggers on `override_approval` / `operation_result` | Rejected | Speculative; one write path, inside the command's transaction |
| recovery-1 | An interrupted backup can leave a whole, unaudited copy in the chosen folder | Rejected | Already a recorded limitation (us7-backup.md); AC-702 holds: nothing partial under a final name |

**ECC `ecc-security-review` checklist, cross-checked by hand** (the reviewers worked from their own brief; the skill's checklist is written for web services, so the cookie, CSRF, JWT and Supabase items do not apply):
- Secrets: none in the source; the test and perf passwords are synthetic and visible as such. Secret scan before each commit.
- Input validation: every command payload goes through its Zod schema in `packages/contracts` before the handler runs; unknown commands and oversized payloads are refused.
- SQL: every value is a bound parameter. The 6 places that build SQL text use constants (`PRODUCT_COLUMNS`, `SHIFT_SELECT`, the migration version), a fixed column list (catalog.ts product update) or table names read from `sqlite_master` (snapshot.ts). No user text reaches SQL text.
- XSS: no `dangerouslySetInnerHTML` or `innerHTML`; React escapes text. The CSP is `default-src 'none'; script-src 'self'; connect-src 'none'` with no `unsafe-*`.
- Rate limiting: sign-in and recovery delays grow with each failure (auth-1, recovery-2 above).
- Errors: the window shows only catalogue text (T069a); logs hold no secrets (US8 evidence).
- No `shell.openExternal` or `openPath` in the app.

## T070 Accessibility (FR-060): partly done
**Static audit** (same workflow, Impeccable `audit` procedure against DESIGN.md; then an adversarial verifier): 10 findings, 9 confirmed, all fixed.

| ID | Finding | Verdict | Resolution |
|---|---|---|---|
| a11y-1 | Zod developer text shown as field errors (People, Setup) | Confirmed, medium | Fixed (see T069a) |
| a11y-2 | Focus ring removed on audit rows | Rejected | The global `:focus-visible` ring is unlayered and wins over Tailwind's `focus:outline-none` |
| a11y-3 | Field and select borders are 1.37:1 (WCAG 1.4.11 needs 3:1) | Confirmed, low | **Fixed**: new token `field` oklch(62% 0 0), recorded in DESIGN.md (token values are still PROPOSED), used on every text field and select. `styles/contrast.test.ts` computes the ratios from tokens.css: **red first** (no token), then 15 passed (10 text pairs ≥ 4.5:1, 5 edges ≥ 3:1) |
| a11y-4 | The override prompt claims to be a dialog but does not trap focus; focus is lost on close and after "Someone else" | Confirmed, medium | **Fixed**: `aria-modal`, Tab/Shift+Tab stay inside, focus returns to the opening button (or the idle-lock button), "Someone else" keeps focus in the prompt so Esc still works |
| a11y-5 | Status messages appear together with their live region (often missed by screen readers); some keep `aria-busy` | Confirmed, low | **Fixed**: shared `Status` component that is always in the page; `aria-busy` removed; Audit announces "N entries shown" or "Nothing was recorded" |
| a11y-6 | Focus drops to the page when a panel or screen closes | Confirmed, medium | **Fixed**: People panels return focus to the button that opened them; a new screen with nothing focused focuses its heading; Back on the PIN step focuses the heading; "Try again" is focused on the unavailable screen |
| a11y-7 | Some errors are not tied to their field | Confirmed, low | **Fixed**: sign-in/unlock, recovery-code password and the audit dates use the field's error (aria-invalid, aria-describedby) |
| a11y-8 | People row buttons all say "Edit", "Reset PIN" … with no person | Confirmed, low | **Fixed**: hidden text adds the name ("Reset PIN for Cris Cashier") |
| a11y-9 | PIN pad Clear/Del leave focus on a hidden button | Confirmed, low | **Fixed**: pad keys never take focus; every key returns focus to the field |
| a11y-10 | Recovery code named through `aria-label` on a `<p>` (prohibited; axe flags it) | Confirmed, low | **Fixed**: hidden spelled-out text beside the visible code |

e2e `tests/e2e/specs/s1-a11y.spec.ts` (**written after the fixes**, 1 passed): no `p[aria-label]` on the recovery screen; focus back on "Add a person" and on "Reset PIN for Cris Cashier"; row buttons named with the person; heading focused after sign-out and after Esc on the PIN step; pad Clear leaves focus in the field; a wrong PIN marks the field invalid and points to the message; the override prompt keeps Tab and Shift+Tab inside, keeps focus after "Someone else", and returns focus to the idle-lock button on Esc.

**Not done** (T070 stays open):
- axe in the e2e runs needs a new dev dependency (`@axe-core/playwright`), which needs the owner's OK.
- The NVDA smoke test needs NVDA installed (it is not on this PC) and a person listening.
- Display scaling 100–150% at 1366×768 was not checked on a real display.

## T071 Performance: dev-PC part only
Harness in two steps (Vitest builds the store because the migrations are imported as raw SQL; Playwright drives the built app):
1. `TPOS_PERF_ROOT=<folder> npx vitest run --config vitest.perf.config.ts perf/s1-fixture --silent=false` (from the repo root) builds a store with **250,000 chained audit entries** (137 MiB, tools/fixtures) and an owner with a synthetic password, and times the startup checks on it.
2. `TPOS_PERF_ROOT=<folder> npx playwright test -c playwright.perf.config.ts` (in tests/e2e): 5 cold starts to the sign-in screen, 10 unlocks, and 199 round trips each of `settings.update`, `auth.listUsers` and `audit.query` through the preload bridge.

Results (store with 250,000 audit entries, 137 MiB):

| Measure | Run 1 (review agents running) | Run 2 (quiet PC) | Run 3 (after the faster check) | Target |
|---|---|---|---|---|
| Cold start to sign-in, 5 starts | p50 4,012 ms, max 10,957 ms | 17,099 / 4,233 / 5,168 / 4,835 / 3,955 ms | 4,908 / 2,924 / 2,469 / 2,938 / 2,951 ms | SC-002: < 5 s (ENV-B) |
| Unlock, 10 times | p50 221 ms, max 838 ms | p50 234 ms, max 344 ms | max 243 ms | < 1 s |
| `settings.update` round trip, 199 | p95 6.9 ms | p95 12.9 ms, max 21.9 ms | p95 11.8 ms, max 196 ms | p95 < 50 ms |
| `auth.listUsers`, 199 | p95 2.4 ms | p95 2.1 ms | (not re-read) | p95 < 50 ms |
| `audit.query` first page, 199 | p95 4.2 ms | p95 3.5 ms, max 6.3 ms | (not re-read) | p95 < 50 ms |

Startup checks timed alone on the same store (3 runs, while other work ran): `quick_check` 2.8–4.0 s; whole-chain check 4.1–4.9 s; the last 1,000 entries 14–93 ms.

**Finding (runs 1–2): SC-002 was not met on the dev PC.** Almost all of the time was the two checks that run before the store opens: `quick_check` and the check of the **whole** audit chain, which `contracts/commands.md` requires at every start (`research.md` had said incremental; that conflict was already noted in us4-audit.md).

**Profile, one fresh process per run** (`scratchpad` scripts, not kept): with the file in the OS cache, `quick_check` takes 0.37 s; its 3–4 s above was disk reads. The chain check took 2.8 s: reading the rows 0.5 s, the generic canonical JSON 1.2 s, and a new hash object per entry 0.9 s.

**Change, contract unchanged** (still the whole chain, at every start, before the store opens):
- `rowJson`, in `packages/store-sqlite/src/audit.ts`, encodes the fixed audit row and gives the same bytes as `canonicalJson`. Anything else (another prototype, an extra key, another value type) goes to `canonicalJson` itself.
- `crypto.hash('sha256', …)` is used once per entry, instead of a new hash object.
- `verifyChain` encodes the selected row without copying it.
- The chain check fell from 2.8 s to 1.8 s on 250,000 entries.
- Tests in `audit-chain.test.ts` ("fast row encoding (T071)"), **red first** (`rowJson` missing): same bytes for odd text (quotes, backslash, control characters, emoji, U+2028, a lone surrogate) and for 2^53−1; falls back for unknown shapes.
- Not done: `mmap_size` would save another 0.2 s, but with a memory map a disk read error crashes the process instead of returning an error, and this check exists for damaged disks.

**Adversarial review of the change** (workflow `t071-chain-speedup-review`: 2 reviewers, each finding checked by a verifier):

| ID | Finding | Verdict | Resolution |
|---|---|---|---|
| F1 | On a row of the wrong type, the old check threw and the new one returns "failed". It also showed that **at startup a check that threw counted as a pass**: no warning, and the last-checked time was set | Confirmed, low (fail-closed) | **Fixed**: `checkChainAtStart` reports a chain it cannot read as failed from entry 1, so the owner is warned and the store still opens (AC-403). Test in `startup.test.ts`, **red first** |
| F2 | `rowJson` did not refuse objects that are not plain, as `canonicalJson` does | Confirmed, nit | **Fixed**: prototype check, with a test |
| F3 | Audit text with a lone UTF-16 surrogate is stored by SQLite as U+FFFD, so that entry never verifies again (a permanent false tamper warning). This bug predates the change | Rejected as "not caused by this change", but reproduced | **Fixed**: the writer makes text well-formed before hashing it (`toWellFormed`). Test that stores and re-reads the entry, **red first** (chain failed at entry 1) |

A STRICT table cannot hold a BLOB in a text column; a test written for that case could not be set up and was dropped.

**Result (run 3)**: cold start p50 2.9 s, max 4.9 s (the first start), so the dev-PC perf test passes. ENV-B is slower and the first start has little margin, so **SC-002 on ENV-B is still open**. If it is missed there, the remaining options change the contract (check after opening, or check incrementally) and need the owner.

## T072 SC-003 combined report: partial
[sc-003.md](sc-003.md): every process-kill harness and its result. SC-003 itself (power-off) and SPK-03 are not run; T072 stays open.

## Still open in Phase 11
| Task | Needs |
|---|---|
| T070 | Owner's OK for `@axe-core/playwright`; NVDA; a scaled display |
| T071 | ENV-B (minimum PC); the owner's decision on the startup checks (below) |
| T072 | T027b power-off runs and SPK-03 (T076) on the ENV-A VM |
| T074 | 3 non-technical testers on ENV-B |
| T075 | ENV-A clean install, quickstart end to end, release evidence rows |

## Checks run (2026-12-11, after all Phase 11 changes)
- `npm run verify`: 66 files, 657 passed, 3 todo.
- `npm run e2e`: 28 tests; 1 failed (the backup message wording, see T069a) and passed after the fix, then `s1-a11y.spec.ts` was added and passed.
- `npm run fault`: 38 passed (788 s).
- Perf harness, runs 1–2: commands within target; cold start failed SC-002 (above).

After the faster chain check (T071), the review fixes and the till key fix:
- `npm run verify`: 665 tests; 1 failed (auth lockout test, 20 s timeout under full-suite load, the known flake in handoff item 6), and the file passed alone (21 passed). Other checks clean.
- `npm run e2e`: the first run had 1 failure, `s2-scpwd` (F8 did nothing). It failed 2 of 3 times alone. Cause: the till's F8/F9 listener was re-registered in a `useEffect`, after paint, so F8 pressed just after a scan reached the old listener, with an empty cart. That race predates this work (TillScreen.tsx was unchanged). **Fixed** with `useLayoutEffect`; then 6 of 6 alone, and the full suite 29 passed.
- Perf harness, run 3: passed (above).
- `npm run fault` was not rerun after these changes. The startup and chain changes are covered by the unit and e2e tests above.
