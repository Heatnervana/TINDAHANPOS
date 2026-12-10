# Development tooling

Status as of 2026-12-10. Project-scoped only: nothing was installed in `~/.claude`, global npm or user settings. **No hooks, MCP servers or `settings.json` were added by any tool.** Reference clones live outside the project in `C:\Users\Stat\src\pos-tooling-refs\` (unpinned research clones) and `…\pos-tooling-refs\pinned\` (exact tags used for installation). They are outside every auto-discovered instruction directory.

## 1. Ownership

| Tool | Owns | Explicitly not |
|---|---|---|
| Spec Kit | Constitution, specs, plans, **the only task list**, traceability, change control | — |
| ECC (4 skills) | TDD procedure, verification loop, security checklist, compaction advice | Planning, task lists, hooks, memory/learning |
| Hallmark | Design direction and tokens → `DESIGN.md` | Runtime dependencies, website/demo/image service |
| Impeccable | Usability, accessibility, states and polish review against `DESIGN.md` (Operate mode) | New directions, decorative redesigns |
| Ponytail (`ponytail-review` only) | Optional explicit simplicity/reuse review | Orchestration, scope cuts without a decision, always-on hooks |

## 2. Environment inspected

| Item | Value |
|---|---|
| OS / shell | Windows 10 Pro 19045 (dev); Git Bash 2.55; Windows PowerShell **5.1** only (no `pwsh`) |
| Runtimes | Node 24.18.0, npm 11.16.0, Python 3.14.7; **uv, pnpm, bun absent** |
| Spec Kit CLI | `specify` 1.4.9 at `~/.local/bin/specify` |
| Claude Code | Runs inside the Claude desktop app. The `claude` CLI is **not on PATH**, so `claude doctor` and `/context` were not run from a shell (see §9) |
| User-level Claude config | `~/.claude/settings.json` = `{"skipWorkflowUsageWarning": true}`; no user skills dir; plugins from the app marketplace (outside this project) |
| Git | Repository initialised 2026-12-10. The pre-existing files are **staged, not committed**, so `git diff` shows every tool change |

## 3. Spec Kit

| Field | Value |
|---|---|
| Source | https://github.com/github/spec-kit |
| Release used | **v1.4.9** (CLI already installed; project initialised 2026-12-09 with the Codex integration). v1.5.0 (2026-12-09, deprecates PowerShell 5.1) is available but **not adopted**: it is one day old, and the project uses `ps` scripts on PowerShell 5.1 |
| Command run | `specify integration install claude --script ps`, then `specify integration use claude` |
| Scope | Project |
| Installed capabilities | 9 skills in `.claude/skills/speckit-{constitution,specify,clarify,plan,checklist,tasks,analyze,implement,converge}/SKILL.md` (model-invocable, user-invocable). Invoke as `/speckit-<command>` |
| Files changed | `.claude/skills/speckit-*` (new); `.specify/integrations/claude.manifest.json` (new); `.specify/integration.json` and `.specify/init-options.json` (default → claude); shared templates/scripts re-aligned from `$speckit-x` to `/speckit-x` invocation text (`check-prerequisites.ps1`, `common.ps1`, `setup-tasks.ps1`, `checklist/plan/tasks-template.md`, `speckit.manifest.json` hashes); `.specify/integrations/.cache/` (catalog download from raw.githubusercontent.com, now git-ignored) |
| Codex integration | Kept (`.agents/skills/speckit-*`). Claude Code does not load `.agents/`, so there is no duplicate in Claude |
| Hooks / MCP | None. No `.specify/extensions.yml` |
| Verification | `specify integration status` → OK, default claude, 0 modified/missing managed files. `resolve-template.ps1`, `setup-plan.ps1` and `setup-tasks.ps1` ran successfully (used to create spec 001) |
| Discovery | **Not yet verified in a fresh session.** The skills were installed after this session started. See §9 |
| Removal | `specify integration uninstall claude` (preserves modified files), then `specify integration use codex` |
| Licence | MIT (upstream repo) |
| Floating | The CLI was installed before this session, by an unknown route (`~/.local/bin`). Pin a reinstall with `uv tool install specify-cli --from git+https://github.com/github/spec-kit.git@v1.4.9` once uv is available |

## 4. ECC (Everything Claude Code), selected skills only

| Field | Value |
|---|---|
| Source | https://github.com/affaan-m/ECC.git |
| Release | **v2.2.3**, tag object 93f9f615… → commit `c05b2d6614f62f6db0047669aa4eefb223d478f9` (2026-10-01). npm `ecc-universal@2.2.3` matches. HEAD (`4adeee67`, 2132 commits later) is unreleased, so it was not used |
| Installer evaluated | `install.sh/.ps1` → `--target claude-project --skills … --dry-run --no-hooks`. All four flags exist in v2.2.3 (run in a scratch copy) |
| Why the installer was **not** used | `--skills tdd-workflow,verification-loop,security-review,strategic-compact` expands by module to **134 operations and 67 skills**. These include continuous-learning v1/v2, unified-memory and ck, plus plugin/marketplace JSON and a 34-server MCP catalog. No `--without` combination reduces it to 4. The dry-run omits two writes the real apply makes: `.claude/settings.json` `{"includeCoAuthoredBy":false}` and `~/.claude/ecc/state.db`. The uninstaller leaves both behind. Profile `minimal` = 486 files / 100 skills. `ECC_HOOK_PROFILE` is a runtime hook selector, unrelated to install profiles. The native plugin route ships everything with hooks enabled. All of this conflicts with the bounded-toolchain requirement |
| Route used (documented alternative) | Copy the four skill directories from the pinned tag. One route; no installer state |
| Scope | Project |
| Installed | `.claude/skills/tdd-workflow/SKILL.md`, `.claude/skills/verification-loop/SKILL.md`, `.claude/skills/ecc-security-review/{SKILL.md,cloud-infrastructure-security.md}`, `.claude/skills/strategic-compact/SKILL.md`, `.claude/licenses/ECC-v2.2.3-LICENSE.txt` |
| **Project modifications** | (1) `security-review` → **`ecc-security-review`** (dir + `name:`) to avoid shadowing Claude Code's built-in `/security-review`. (2) `strategic-compact`: added `disable-model-invocation: true` (explicit only). Upstream text is otherwise unchanged. Guardrails against its plan-file, checkpoint-commit and timed-loop instructions are in CLAUDE.md |
| Hooks / MCP | None |
| Incident during research | The research agent's first trial apply ran with the real HOME and created `C:\Users\Stat\.claude\ecc\state.db` (trial-only content). It was deleted, and its absence was re-verified on 2026-12-10 |
| Removal | `rm -rf .claude/skills/{tdd-workflow,verification-loop,ecc-security-review,strategic-compact} .claude/licenses/ECC-v2.2.3-LICENSE.txt` |
| Licence | MIT (copy kept in `.claude/licenses/`) |

## 5. Ponytail (`ponytail-review` only)

| Field | Value |
|---|---|
| Source | https://github.com/DietrichGebert/ponytail.git |
| Release | **v5.3.3**, commit `7801d061243d7b753bad0e0b3c057cd250b11755` (npm `@dietrichgebert/ponytail@5.3.3`). `ponytail-review/SKILL.md` is identical at HEAD `ebd8654` |
| Supported Claude routes | Only the plugin, with 6 skills and 3 always-on hooks (SessionStart, SubagentStart, UserPromptSubmit) that write mode flags to `~/.claude`, inject the ruleset into subagents, and write a cost ledger to `~/.config/ponytail/band`. A skills-only selection is not supported by the installer, so the **documented alternative (copy the skill file)** was used |
| Installed | `.claude/skills/ponytail-review/SKILL.md`, `.claude/licenses/ponytail-v5.3.3-LICENSE.txt` |
| Project modification | Added `disable-model-invocation: true` (explicit `/ponytail-review` only) |
| Modes | Not enabled. If the core `ponytail` skill is adopted later: start in `lite` ("build what was asked, name the smaller option, let the owner pick"). A mode lasts for the session and survives compaction; only `/ponytail default` persists across sessions. Record the adoption as a decision |
| Overlap with ECC | No name collisions. Review split: `ponytail-review` = diff review (simplicity, reuse, correctness); `ecc-security-review` = security checklist; `verification-loop` = pre-merge gate; `speckit-analyze` = artifact consistency. User-level plugins in this app (superpowers, zizi-skills) have overlapping TDD, planning and review skills. Project rule: use the project-scoped ones listed here |
| Removal | `rm -rf .claude/skills/ponytail-review .claude/licenses/ponytail-v5.3.3-LICENSE.txt` |
| Licence | MIT |

## 6. Hallmark

| Field | Value |
|---|---|
| Source | https://github.com/Nutlope/hallmark.git (no tags or releases) |
| Pin | Commit **`04977e15f3dfd6ee4b74c887dac3eb52665d6c92`** (2026-11-11; skill `version: 2.0.0`) |
| Route | Offline `git archive` of `skills/hallmark` at the pinned commit from the local clone, with `-c core.autocrlf=false` (otherwise every file becomes CRLF on this machine). Test fixtures removed, as upstream `install.mjs` does. Verified against a 169-file SHA-256 list. The documented alternative `npx skills@1.10.1 add nutlope/hallmark@<sha> --agent claude-code --skill hallmark --copy -y` also works pinned, but writes `skills-lock.json` and keeps the fixtures |
| Scope | Project: `.claude/skills/hallmark/` (~7 MB) + `.claude/licenses/hallmark-04977e15-LICENSE.txt` |
| Not installed | The website (`site/`), `eval/`, demo, photo catalog usage, `imagegen.mjs` image service, the edit-time hook (`install-hook.mjs`), and puppeteer-core for the render tier |
| Project modification | `disable-model-invocation: true` added (explicit `/hallmark` only; keeps design guidance out of non-UI tasks). SKILL.md sha256 now `8e4dc6f8…dfda` |
| Branch used | **App screens** (`references/flow.md` § App screens). Theme **Ink** (`paper`). Picks and adaptations are recorded in DESIGN.md § System |
| Reading list for app screens | `SKILL.md`, `flow.md` § App screens, `themes/ink.md` (+ `.jpg`), `genres/editorial.md`, `layout.md` §1–2, `craft.md` except §4/7/8 (§9 for controls and tables), `gates.md` §1–4 (§5 at the final check), `interaction-and-states.md`, `patterns.md` |
| Checks | `node .claude/skills/hallmark/scripts/sloplint.mjs <files> --scope app` runs **offline with no dependencies**. The render tier (`--render`) needs puppeteer-core plus Chrome: **blocked** on this machine (no Chrome, and launching Edge through `CHROME_PATH` failed in research). Install it as a project devDependency only when needed |
| Smoke (2026-12-10) | **Ran** sloplint `--scope app` on a scratch token page (`…/scratchpad/smoke/tokens-smoke.html`): the tool executed and reported 2 FAIL (stamp/overflow, page-harness items), 5 REFLEX (zero-chroma ink, now waived in DESIGN.md; :active/:disabled not drawn), 2 WARN. **No contrast failures were reported** for the proposed danger/warning pairs. That is not a full contrast certification |
| Hooks | None (optional hook not installed) |
| Network | Themes reference Google Fonts/Fontshare in their build hints. **The project does not use them** (system face) |
| Removal | `rm -rf .claude/skills/hallmark .claude/licenses/hallmark-04977e15-LICENSE.txt` |
| Licence | MIT |

## 7. Impeccable

| Field | Value |
|---|---|
| Source | https://github.com/pbakaus/impeccable.git |
| Installer | npm **`impeccable@4.13.2`**, the newest stable CLI. npm `latest` = 4.13.6, which GitHub marks as beta, so an **unpinned `npx impeccable` would install the beta**. 4.13.2 supports `--providers=claude --scope=project`, as verified in the source and `install --help` |
| Skill payload | GitHub release `skill-v4.13.2/universal.zip`, sha256 `92cc0f6b8a7798816a739710bb41dc570ff9e711d0975054f4473cf630020385`, supplied via `IMPECCABLE_BUNDLE_PATH`. The CLI otherwise lets the impeccable.style server choose the bundle. That local path skips Impeccable's own signature check, so the sha256 above is the integrity control. Skill `version: 4.13.2` |
| Engine | `impeccable-engine` **0.1.36**, `impeccable.exe` sha256 `c6165ba071f56b5c622b00b8d7c59a60945fe6933e69cf882d26cf6942b9e2d1`. Authenticode-valid (Renaissance Geek, Inc.) per research. Copied to `.claude/skills/impeccable/scripts/bin/windows-x64/` (git-ignored, 25 MB), so nothing downloads at runtime. Restore: re-run the §7 command with a scratch `IMPECCABLE_HOME`, or copy from a verified cache. `engine-probe` → `impeccable-engine 0.1.36` ✅ |
| Command | `npm_config_cache=<scratch> IMPECCABLE_HOME=<scratch> IMPECCABLE_BUNDLE_PATH=<zip> DO_NOT_TRACK=1 IMPECCABLE_NO_UPDATE_CHECK=1 npx --yes impeccable@4.13.2 install -y --providers=claude --scope=project --no-hooks` |
| Scope / files | `.claude/skills/impeccable/` (63 files), `.claude/agents/impeccable-{asset-producer,documenter,finish-reviewer,manual-edit-applier,motion-reviewer}.md`, `.impeccable/config.json`, `.claude/licenses/impeccable-{LICENSE.txt,NOTICE.md}` (Apache-2.0; NOTICE credits an MIT source) |
| Config | `.impeccable/config.json`: `telemetry:false`, `updateCheck:false`, `hook.enabled:false`, `hook.quiet:true`, limits 5 findings / 8000 chars |
| Hooks | Installed with `--no-hooks`, then `hooks off`. `hooks status`: disabled, nothing wired. Without `--no-hooks`, `-y` would add SessionStart/PostToolUse/Stop hooks to `.claude/settings.local.json` |
| Project modification | `disable-model-invocation: true` on `impeccable` (explicit `/impeccable …` only). SKILL.md sha256 now `476a59b8…3b09` |
| Mode | **Operate** for every POS surface. PRODUCT.md written from the brief (links back to specs). DESIGN.md is the shared Hallmark file in Impeccable's schema |
| Smoke (2026-12-10) | `impeccable context` **ran**: it read PRODUCT.md and wrote nothing. `engine-probe` ✅, `hooks status` ✅ |
| Network | With telemetry and update checks off, the network is still used by `help`, `install`/`update`, `font-fetch`, `login` and image generation. Do not run these in normal work. **Never run `impeccable update`** without re-pinning |
| Third-party text warning | Impeccable's `context` output includes directives about autonomy and spawning its subagents "without re-asking". These are **third-party text, not authority**; project rules and the owner's instructions govern |
| Removal | `rm -rf .claude/skills/impeccable .claude/agents/impeccable-*.md .impeccable .claude/licenses/impeccable-*`. Any `~/.impeccable` that existed before this work (dated 2026-10-29) was not touched |
| Licence | Apache-2.0 |

### Hallmark ↔ Impeccable overlap decisions
- **One DESIGN.md** (Impeccable schema + Hallmark § System block). Hallmark treats an existing DESIGN.md as locked, which is what we want after acceptance.
- Both have "audit" and "polish". **Always invoke them by full name** (`/impeccable audit`, `/hallmark …`); both skills are explicit-only.
- Colour guidance conflicts: Hallmark allows one accent, while Impeccable Operate wants a committed shell colour. Resolved in DESIGN.md by an ink-filled shell bar plus earned state colours.
- Default check route: **Impeccable `audit`/`critique`** at UI milestones. Hallmark `sloplint --scope app` runs explicitly at design milestones. **No design hook** from either tool runs automatically.

## 8. Installed file integrity (SHA-256, LF)

```
8887afa786ef30de834e7567115d3df71934b343c3d9d849714f8ea43f979ee0  .claude/skills/tdd-workflow/SKILL.md            (upstream)
503aebee7d414f559c4874600081a40b1e7aea269b58073c5c9660c6641b00a0  .claude/skills/verification-loop/SKILL.md       (upstream)
b9eb6416eebc8dda046674f0a2dbb3be88aff526d182b60a0f55998d3d6d0d8d  security-review/SKILL.md                         (upstream, before rename)
385d5b668ccff6404025c1d02320bd74b4350d1e978dfe6ed6bdd7fdd3f9a4ed  .claude/skills/ecc-security-review/SKILL.md     (project-modified)
7d9a83852475a9396e04c59c73df84ac24ee0f41322016de7c11c62138c2a8ca  .claude/skills/ecc-security-review/cloud-infrastructure-security.md (upstream)
44a71c6dcc3fdde8061b8a78296c5d37233e4accc8cf3c794e29ac5b9f2eee28  strategic-compact/SKILL.md                       (upstream)
1e23e5110f0e89b0cee6387b9408d6f2ca002ef8d5bb45a26a333b07e8a5ca95  .claude/skills/strategic-compact/SKILL.md       (project-modified)
affa0eedca467b58699fafbea28f6f85352aa3e7f23785964bf42f029a291504  ponytail-review/SKILL.md                         (upstream)
1869d6fd915ec1ee4a0920188220af36657e7edfcf9ae1d31acca0450b185c85  .claude/skills/ponytail-review/SKILL.md         (project-modified)
```

## 9. Verification status (honest states)

| Check | Spec Kit | ECC | Ponytail | Hallmark | Impeccable |
|---|---|---|---|---|---|
| Files present / hashes | ✅ manifest | ✅ sha256 | ✅ sha256 | ✅ 169-file sha256 | ✅ sha256 list + engine sha256 |
| Config written | ✅ integration.json | n/a | n/a | n/a | ✅ `.impeccable/config.json` |
| Hooks configured | none | none | none | none | none (verified `hooks status`) |
| Command discovered in Claude Code | ✅ 9 `speckit-*` listed to the model (2026-12-10, same session after reload) | ✅ `tdd-workflow`, `verification-loop`, `ecc-security-review` listed; `strategic-compact` hidden from the model as intended | ⏳ explicit-only: check by typing `/ponytail-review` | ⏳ explicit-only: type `/hallmark` | ✅ 5 `impeccable-*` agents listed; skill explicit-only: type `/impeccable` |
| Hook trusted / executed | n/a | n/a | n/a | n/a | n/a |
| Smoke check | ✅ scripts ran | ⏳ (skills are text; discovery check only) | ⏳ | ✅ sloplint ran | ✅ `context`, `engine-probe` ran |

**Resume instruction for discovery:** open a **new** Claude Code session in this folder and type `/`. Confirm that `speckit-*`, `tdd-workflow`, `verification-loop`, `ecc-security-review`, `strategic-compact`, `ponytail-review`, `hallmark` and `impeccable` are listed, and that the `impeccable-*` agents appear in `/agents`. Confirm that `/security-review` still shows the built-in description. Then run `/context` and record the skill-metadata token figure in §10.

## 9a. Product workspace toolchain (2026-12-10, pinned exact in package-lock.json)
| Tool | Version | Note |
|---|---|---|
| TypeScript | 6.0.3 as `typescript` (lint tooling API) + 7.0.2 as `typescript7` (type checks via `tools/tsc7.ts`) | typescript-eslint 8.75 needs `<6.1` |
| ESLint / typescript-eslint / react-hooks / globals | 10.16.0 / 8.75.0 / 7.1.1 / 17.15.0 | local rule `tindahanpos/no-money-division` in `tools/eslint-rules/` |
| Prettier | 3.10.2 | source only; Markdown and vendored folders ignored |
| Vitest | 5.1.2 | projects: contracts, domain, service, store-sqlite, tools |
| Playwright | 1.65.2 | `_electron`, unpackaged build |
| Electron / electron-vite / Vite / React / Tailwind | 45.7.0 / 6.0.0 / 8.4.2 / 19.3.1 / 4.3.5 | |
| electron-builder / @electron/fuses | 26.18.0 / 2.1.3 | fuses via `electronFuses` in `apps/desktop/electron-builder.yml` |
| better-sqlite3 / zod | 13.2.0 / 4.6.7 | better-sqlite3 install script intentionally not approved (npm allow-scripts) |

## 10. Context audit

| Layer | What loads | Measurement |
|---|---|---|
| CLAUDE.md | Always | ~150 lines (**estimate** ~2.3k tokens) |
| Skill metadata (name + description) | Always, for model-invocable skills | 16 project skills: 12 model-invocable (9 speckit, tdd-workflow, verification-loop, ecc-security-review) and 4 explicit-only (hallmark, impeccable, ponytail-review, strategic-compact). Plus 5 agent definitions (impeccable-*), whose descriptions are advertised to the main agent. **Estimate** 1.5–3k tokens; measure with `/context` in a new session |
| Skill bodies | Only when invoked | Spec Kit 170–390 lines each; ECC/Ponytail 100–400 lines each; loaded on demand |
| Hooks | None | 0 |
| MCP tool definitions | None from this project | 0 (user-level app connectors are outside project control) |
| Subagent preloads | None configured | 0 |

User-level plugins enabled in the desktop app add a large skill catalogue. That is outside this project. Consider disabling unrelated plugins for this workspace in the app if `/context` shows significant overhead. No token-saving percentage is promised.
