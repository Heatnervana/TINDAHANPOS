# Spikes (throwaway)

Code here answers one technical question each and is **never** copied into `apps/` or `packages/`. Results live in `specs/<feature>/evidence/`.

| Spike | Folder | Evidence |
|---|---|---|
| SPK-01, SPK-05, SPK-15 | `stack-core/` | `specs/001-store-foundation/evidence/spk-01.md`, `spk-05.md`, `spk-15.md` |

Re-run on a clean VM: copy `stack-core/release/win-unpacked/` (or install `release/*Setup*.exe`), then run `node tools/attack.js <out.json> <scratchDir>` from a machine with Node, or run the exe with `--spike-run --spike-out=<file>`.
