# ADR-0002: Exact money and quantity representation

**Status**: Proposed · 2026-12-10 · Constitution I

## Context
POS totals must be exact. JavaScript `number` is a binary float. Weighed and piece-from-pack sales need fractional quantities.

## Decision
- Money is stored and computed as **integer centavos** (SQLite `INTEGER`, JS `number`, asserted `Number.isSafeInteger`). The currency is recorded per transaction (`PHP`).
- Quantity is **integer milli-units** (×1000). A unit conversion is an integer factor between units of the same product.
- Line amount = `round_half_away_from_zero(unit_price_centavos × qty_milli / 1000)`. Use `BigInt` for the intermediate product when it can exceed 2^53, and assert bounds afterwards.
- Discount allocation across lines uses the largest-remainder method, so the parts sum to the whole exactly.
- Tax extraction and rounding placement (per line or per document) is **not decided here**. It belongs to the S2 spec after the fiscal review (OA-4, UD-01).
- Bounds: unit price ≤ ₱1,000,000.00; line total ≤ ₱10,000,000.00; quantity 0.001 to 100,000. Values outside these are refused with `VALIDATION`.

## Consequences
- One domain module owns all arithmetic, with property-based tests (fast-check) for associativity of allocation, sum-preservation and bounds.
- Display formatting (`₱1,234.50`) is done only at the edge.
- A decimal library is unnecessary, and the cost is discipline: no `/` on money outside the domain module (lint rule).

## Alternatives
Decimal libraries (decimal.js, big.js) are viable but add a dependency and still need rounding rules. Pure `BigInt` everywhere is awkward with JSON and SQLite.
