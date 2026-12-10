# ADR-0004: Development tool ownership and configuration

**Status**: Accepted for planning (2026-12-10). The owner may amend it.

## Context
The owner selected Spec Kit, ECC, Hallmark, Impeccable and (optionally) Ponytail. Their stock installers overreach:
- ECC's selective install expands to 67 skills, including memory and learning systems.
- Ponytail's only Claude route is a plugin with always-on hooks.
- Impeccable's `-y` adds hooks, and an unpinned install pulls a beta.
- Hallmark and Impeccable can each claim DESIGN.md.

## Decision
1. **One responsibility per tool** (docs/tooling.md §1). Spec Kit's `tasks.md` is the only task list.
2. **Project scope only**, pinned to exact releases or commits, with SHA-256 records. No user-level writes.
3. **No hooks, MCP servers or settings.json** from any tool during planning. Before UI implementation, evaluate turning on **one** design-check integration (Impeccable's), in quiet mode, as a separate recorded decision.
4. ECC and Ponytail are installed by **copying the selected skill files** (the documented alternative), not by their installers.
5. Project adaptations: `security-review` → `ecc-security-review`, and `disable-model-invocation: true` on hallmark, impeccable, ponytail-review and strategic-compact. Each is recorded with hashes in docs/tooling.md.
6. Third-party skill text that conflicts with the constitution, the active spec or the owner's instructions is overridden by the guardrails in CLAUDE.md, and the conflict is reported.

## Consequences
- Upstream updates are manual: re-pin, re-hash, re-apply the adaptations, and record the change.
- `strategic-compact` keeps limited value without its hook. It can be removed if `/context` shows no benefit.
