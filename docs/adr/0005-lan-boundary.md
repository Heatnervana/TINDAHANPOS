# ADR-0005: Future LAN mode boundary

**Status**: Proposed · 2026-12-10 · CR-04

## Decision
Build release 1 so that LAN mode needs a new **host and transport**, not new business logic:
- The core service has no `electron` imports and communicates only through the command envelope (architecture §4).
- Every write command is idempotent by `opId`, and `op.status` exists from S1.
- The future topology is one authoritative host with its DB on the host's local disk, and tills as authenticated clients. **Never** SQLite over SMB/NAS/sync folders.
- On host/LAN loss a till keeps the cart, stops shared checkout, and reconciles by `opId` after reconnecting. Independent offline tills that later merge transactions are explicitly a separate future feature.

## Consequences
A small amount of extra S1 work (envelope, `operation_result`, `op.status`). The LAN details (pairing, TLS pinning, version negotiation, standalone→LAN migration) are in architecture §8 and are specified in S6.
