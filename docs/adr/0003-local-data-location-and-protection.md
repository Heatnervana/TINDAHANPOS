# ADR-0003: Local data location, install scope, protection at rest

**Status**: Proposed · 2026-12-10 · PD-02, PD-03

## Decision
- **Per-machine NSIS install** to Program Files. The till PC is shared by several Windows accounts, and per-user data would split the store.
- Business data goes in `%PROGRAMDATA%\TindahanPOS\`, which the installer creates with Modify for the local `Users` group. Uninstall leaves it in place. In-app deletion of a real store is **not offered** (constitution II; OD-105).
- **No database encryption at rest in release 1.** Secrets are stored as slow hashes (scrypt or Argon2id, chosen in the S1 plan). Rationale: SQLCipher adds a native-module and key-management risk, and a key stored on the same PC protects little against someone holding the PC. Revisit if customer data such as credit lists or IDs enters scope.
- Off-PC backups may be passphrase-encrypted. That is decided in S4, and the decision must weigh the lockout risk for merchants.
- Electron's single-instance lock (per Windows user session) plus a machine-wide lock file `%PROGRAMDATA%\TindahanPOS\instance.lock` holding the PID and Windows user, so that a second Windows session gets an explanation (research R-8).

## Consequences
A per-machine install needs admin rights once. Any local Windows user on the till can copy `store.db`, so physical and account security is part of merchant onboarding.
