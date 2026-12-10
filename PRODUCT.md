# Product

<!-- impeccable:product-schema 1 -->

> Concise product context for design tools. **Not a requirements source.** The authority is [the constitution](.specify/memory/constitution.md), [docs/product-plan.md](docs/product-plan.md) and the active spec under `specs/`. Written 2026-12-10 from the owner's brief. Facts marked *(proposed)* are planning defaults, not owner-confirmed.

## Platform

web

(The renderer is web technology inside an Electron Windows desktop app: keyboard/scanner-first, 1366×768 minimum. See [docs/architecture.md](docs/architecture.md).)

## Stack
Electron + React + TypeScript + Tailwind CSS 4 + owned shadcn/ui components; SQLite locally ([ADR-0001](docs/adr/0001-desktop-stack.md), proposed).

## Users
- **Cashier**: often a family member or a single staff member, serving a queue at a small counter. Scans or searches items, takes cash or records an e-wallet payment, gives change. Busy, standing, frequently interrupted.
- **Owner/manager**: sets up products and prices, receives stock, approves voids, refunds and discounts, closes the shift and counts cash, reads daily reports. Often not technical.

## Product Purpose
A point of sale that a small Philippine store can install from an offline installer and trade on all day without internet: exact totals, no lost or duplicate sales, accountable staff actions, simple stock tracking, receipts, reports and backups. Success means a pilot store trading full days on it, with shift cash reconciling to recorded sales.

## Positioning
Offline-first desktop reliability for the sari-sari / mini-grocery segment: works through internet outages and brownouts, keeps one merchant's data on their own PC, and is honest about fiscal status (it never claims BIR compliance without validation).

## Operating Context
- A counter PC (often low-end, 1366×768) with a USB barcode scanner (keyboard wedge), an 80 mm or 58 mm ESC/POS receipt printer and a cash drawer.
- PHP currency, Asia/Manila time; frequent brownouts; unreliable internet.
- Items sold per piece from packs ("tingi"), sachets and loose goods *(pilot discovery)*; senior/PWD/solo-parent discounts at the counter *(pending fiscal review)*; cash first, with GCash/Maya recorded by the cashier.

## Capabilities and Constraints
- Release 1: one PC, local database; future LAN mode with one store host and several tills.
- Pilot scope: the 10 areas in [product-plan §4](docs/product-plan.md#4-pilot-scope-release-1).
- Constraints: fully offline UI (no CDN fonts, icons or images); keyboard-operable everything; financial history is append-only; printing follows the committed sale.
- Undecided: VAT vs non-VAT pilot merchant, BIR accreditation path, pack/piece and weighed goods, credit (utang). See product-plan §2.3.

## Brand Commitments
None yet. The product name is a working title.

## Evidence on Hand
No real merchant data, logos, photography or testimonials exist. **Do not fabricate figures, store names or metrics** in comps; use clearly synthetic examples.

## Product Principles
1. The counter never waits: scanning and payment are the fastest paths, and focus never gets lost.
2. A sale is either complete or it is not. The screen always says which, and nothing is ever lost or doubled.
3. Every exception is accountable: who did it, who approved it, and why.
4. Plain words for non-technical owners. Every error says what to do next.

## Accessibility & Inclusion
WCAG 2.2 AA contrast; visible focus; full keyboard operation; usable at 100–150% scaling; never colour alone. English first, with Filipino labels as a later localization *(proposed)*.
