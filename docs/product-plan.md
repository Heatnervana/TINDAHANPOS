# Product plan: TindahanPOS (desktop)

Status: **Draft for owner review** · Created 2026-12-10 · Owner: project owner · Change control: edits after acceptance go through a Spec Kit feature or a recorded decision in `docs/adr/`.

Sources: the owner's master brief (2026-12-10 session) and [.specify/memory/constitution.md](../.specify/memory/constitution.md) v1.0.0.
`PH_Retail_POS_Blueprint.md` and `PH_Retail_POS_Backlog.csv` were **not supplied**. They are absent from this repository and from the Desktop, Documents and Downloads folders. This plan does not reconstruct them, and it treats any earlier cloud/PWA plan as superseded. If those files are supplied, reconcile them against §2 and record every difference as a decision.

## 1. Product summary

A commercial-quality Windows desktop point of sale that a small Philippine retailer (sari-sari store, mini grocery or small general store) installs from an offline installer and runs on one PC with a local database. Selling, inventory, accounts, reports and backups work with no internet. Each merchant owns a separate local business database. A later release may let several checkout PCs share one authoritative store host over the LAN.

## 2. Requirements register

### 2.1 Confirmed (from the owner brief)

| ID | Requirement |
|---|---|
| CR-01 | Windows desktop application; **Windows 10 22H2 x64 and Windows 11 x64** are both qualified (owner, 2026-12-10). Windows 10 is past Microsoft's end of support, so the release notes must say so |
| CR-02 | A complete offline installer with first-run setup, shortcuts, upgrades, recovery and uninstall behavior |
| CR-03 | Release 1: one computer with a local database |
| CR-04 | Future option: several tills that share one authoritative store service on the LAN |
| CR-05 | Each merchant owns a separate local business database |
| CR-06 | Selling, inventory, local accounts, reporting and backups work offline |
| CR-07 | Currency PHP; business timezone Asia/Manila |
| CR-08 | Initial market: PH mini groceries, sari-sari stores, small general retailers |
| CR-09 | Pilot scope covers the ten areas in §4 |
| CR-10 | Money is exact; sales are atomic and idempotent; financial history is immutable; printing follows the commit (see [quality-release-plan.md](quality-release-plan.md) §2) |
| CR-11 | PH fiscal rules are a separately researched and validated workstream. No guessed rules, and no claim of BIR compliance |
| CR-12 | External payments (GCash, Maya, cards) are recorded by the cashier unless a working integration confirms them |
| CR-13 | First usable version accepts **cash** (with change) and **cashier-recorded e-wallet** payments (GCash/Maya with a reference number). There is no automatic confirmation (owner, 2026-12-10) |
| CR-14 | Product name **TindahanPOS** (owner, 2026-12-10) |
| CR-15 | Design direction: light and plain (DESIGN.md Ink direction) accepted in principle (owner, 2026-12-10) |

### 2.2 Proposed defaults (adopted for planning; owner may override)

| ID | Default | Why |
|---|---|---|
| PD-01 | Electron + React + TypeScript + SQLite (better-sqlite3), electron-builder NSIS. See [ADR-0001](adr/0001-desktop-stack.md) | Mature offline Windows packaging and a web UI skill set |
| PD-02 | Per-machine install (Program Files). Business data in `%PROGRAMDATA%\TindahanPOS\stores\<storeId>`, with Modify for local Users (ADR-0003) | A shared till PC is used by several Windows accounts |
| PD-03 | One running instance per PC (single-instance lock) | Prevents two writers |
| PD-04 | Money in integer centavos; quantities as integer milli-units (0.001) | Exact arithmetic, and it supports weighed goods later |
| PD-05 | Tax-inclusive shelf prices (customary in PH retail), with VAT extracted per line and the rounding rule defined in the slice spec | Matches the shelf price the customer sees |
| PD-06 | **CONFIRMED (owner 2026-12-10).** Negative stock **allowed with warning** at checkout and flagged in reports, configurable per store | Sari-sari stock records are rarely exact; blocking a sale loses trade |
| PD-07 | **CONFIRMED (owner 2026-12-10).** Local accounts: owner, manager, cashier roles. Password for owner/manager. A 4–6 digit PIN is the cashier's sign-in and unlock secret (spec 001), rate-limited in the service | Speed at the till. Money-moving overrides always need a manager password |
| PD-08 | Receipt printer: 80 mm and 58 mm ESC/POS through the Windows spooler (RAW); cash drawer through the printer kick port | The most common setup in PH stores, with no extra driver work |
| PD-09 | Barcode scanner as an HID keyboard wedge with an Enter suffix | Works without drivers |
| PD-10 | Signed manual updates first; automatic update is a separate later feature | Controlled rollout for a pilot |
| PD-11 | **CONFIRMED (owner 2026-12-10).** English UI first; Filipino labels as a later localization feature | Scope control. Confirm with the pilot merchant |
| PD-12 | Automatic local backup on shift close and daily, plus a prompted copy to a removable drive or second disk; retention 30 daily / 12 monthly | A second file on the same disk is not disaster recovery |

### 2.3 Unresolved decisions (need the owner or the pilot merchant)

The decisions needing the owner now are listed in [handoff.md](handoff.md); the rest are resolved through pilot discovery (§8).

| ID | Question | Impact | Recommendation |
|---|---|---|---|
| UD-01 | **Deferred by owner (2026-12-10).** Pilot merchant tax profile: VAT-registered or non-VAT (percentage tax / BMBE)? | Invoice format, tax lines, reports, BIR registration path | Choose a **non-VAT** pilot merchant if possible, but build tax computation so it can be configured |
| UD-02 | **Deferred by owner (2026-12-10): build first.** Will you (the vendor) apply for BIR software accreditation? Research says RMO 24-2023 needs a per-version vendor accreditation, the merchant's PTU/MIN is applied for through the supplier's eAccReg account, and "major enhancements" may need re-accreditation (FIS-28) | Release gating, timeline, cost, the upgrade cadence | Yes: plan the accreditation as a pilot prerequisite and confirm it with a qualified PH tax practitioner. Until then, a pilot that issues invoices cannot go live |
| UD-03 | **CONFIRMED for the first usable version (owner 2026-12-10).** Selling packs as pieces ("tingi": cigarettes, sachets, candies) | Unit model, inventory | **Include before pilot**: pack→piece conversion is likely day-one need |
| UD-04 | **Deferred (owner 2026-12-10).** Customer credit / "listahan" (utang) | Accounts receivable, risk, privacy | Defer to roadmap unless the pilot merchant cannot trade without it |
| UD-05 | **CONFIRMED (owner 2026-12-10)**: weighed goods with decimal quantity entry. Scale integration later | Quantity entry, labels | Manual decimal quantity entry in pilot; scale integration later |
| UD-06 | **Deferred.** Expiry/lot tracking | Inventory | Defer |
| UD-07 | **CONFIRMED (owner 2026-12-10)**: senior citizen / PWD discounts in the first usable version. Statutory discounts at pilot (FIS-17…19: 20% + VAT exemption on listed goods, 5% on basic necessities capped at ₱125/week, solo-parent 10%) | Fiscal correctness, ID capture | Include. A grocery will meet these customers, so spec them in S2/S3 after fiscal review |
| UD-08 | **No devices yet; owner accepts the recommendation (2026-12-10).** Pilot hardware models (printer, scanner, drawer, PC spec, display resolution, touch or not) | Qualification matrix | Pick one 80 mm printer (e.g. Xprinter XP-80 series or Epson TM-T82X), one USB HID scanner, 1366×768 minimum |
| UD-09 | Code-signing route and budget | SmartScreen warnings, trust | Get a signing certificate (or a cloud signing service) before the pilot installer |
| UD-10 | **Answered: one developer (owner) + Claude, no target date (2026-12-10).** Team size, pilot date and pilot site count | Slice ordering, test depth | Assume 1–2 developers and one pilot store |

## 3. Users and roles

| Role | Typical person | Key permissions (summary; full matrix in feature specs) |
|---|---|---|
| Owner | Store owner | Everything, including setup, users, backup/restore, price changes and reports |
| Manager | Trusted family member or supervisor | Overrides (void, refund, price override, discount over limit), shift close, receiving, adjustments |
| Cashier | Staff | Sell, hold/recall carts, accept cash and record external tenders, open their own shift |
| Support (future) | Vendor support | No standing access; works from a merchant-exported support bundle |

## 4. Pilot scope (release 1)

1. First-run business, register and owner setup; hardware configuration.
2. Local accounts, roles, lock/unlock, recovery and audited manager overrides.
3. Products, categories, barcodes, units, prices, and controlled CSV import/export.
4. Keyboard/scanner checkout, search, cart editing, quantity/unit changes, held carts, discounts, cash and change, and payment recording.
5. Shift open, float, cash in/out, close, reconciliation and variance.
6. Inventory opening balances, receiving, adjustments, counts and low-stock visibility.
7. Sale history, permitted void/correction, partial and full returns, refunds and restock decisions.
8. Receipts/invoices, printer setup, durable print jobs and identifiable reprints.
9. Daily sales, tenders, taxes, discounts, returns, cash and inventory reports.
10. Backup, verified restore, diagnostics, installation, upgrades and recovery.

**Pilot-gated by discovery** (included before pilot if the merchant needs it to trade): UD-03 pack/piece, UD-05 weighed quantity, UD-07 statutory discounts, UD-04 credit.

**Roadmap (not release 1):** LAN multi-till, loyalty, multi-branch, customer credit (unless UD-04 makes it pilot-critical), purchase orders, payment-provider integration with confirmation, automatic updates, cloud backup/sync, Filipino localization, e-invoicing transmission (timing set by fiscal research).

## 5. Key workflows

```mermaid
flowchart LR
  A[Install] --> B[First-run setup: business, register, owner]
  B --> C[Add/import products & opening stock]
  C --> D[Open shift with float]
  D --> E[Scan / search → cart]
  E --> F[Tender: cash or recorded external]
  F --> G[Commit sale atomically]
  G --> H[Print receipt from committed record]
  H --> E
  D --> I[Cash in/out]
  E --> J[Hold / recall cart]
  G --> K[Return / refund with link to original]
  D --> L[Close shift: count, variance, Z-style summary]
  L --> M[Automatic backup + reports]
```

Alternate and failure flows (printer offline, crash mid-sale, duplicate submit, permission denied, disk full) are specified per feature and in [architecture.md](architecture.md) §6.

## 6. Delivery slices and milestones

| Slice | Name | Demonstrable outcome | Status |
|---|---|---|---|
| S0 | Tooling, decisions, discovery, spikes | Toolchain installed; decisions recorded; spikes SPK-01…SPK-16 ([research §8](research/stack-hardware-research.md)) run with evidence | **In progress** (tooling and planning done; spikes planned) |
| S1 | Installed shell and store foundation | A test-signed (unsigned acceptable) offline installer on clean Win11 (production signing is S5, SPK-13); first-run setup; owner/manager/cashier accounts; lock/unlock; audit log; DB migrations and pre-migration snapshot; diagnostics | **Fully specified**: [specs/001-store-foundation](../specs/001-store-foundation/spec.md) |
| S2 | First sale | Minimal catalog + barcode, **pack→piece units and weighed (decimal) quantities**, shift open/close with float, cart, cash tender **and recorded e-wallet tender (GCash/Maya + reference)**, **senior/PWD discount (configurable, unvalidated rules)**, atomic idempotent commit, stock movement, durable print job and receipt, reprint, basic day summary | **Prototype built in the dev build (2026-12-11)** from `specs/002-first-sale/` (accepted by the owner as the S2 baseline, 2026-12-11). Fiscal parts configurable and unvalidated; non-VAT default kept (UD-01); UD-02 deferred by the owner (“build first”) |
| S3 | Inventory and corrections | Receiving, adjustments, counts, low stock, sale history, void/return/refund with restock decision, shift reconciliation and variance | Outline |
| S4 | Reports, backup/restore, hardware | Reports set, scheduled and external backups, verified restore drill, printer/scanner qualification matrix | Outline |
| S5 | Installer hardening and pilot readiness | Production signing, upgrade-interruption drills on real tills, replacement-PC recovery, ownership-verification support procedure, merchant docs, fiscal activation (and training removal) path | Outline |
| S6 | LAN host and client enrollment (optional) | One host with authoritative DB; paired tills; operation-ID reconciliation | Roadmap |

Discovery-gated items (UD-03, UD-05, UD-07) slot into S2/S3 when confirmed. **Reliability rule:** an invariant is never deferred past the first slice that depends on it. For example, idempotent commit and print-after-commit land in S2, not S5.

## 7. Dependencies and critical path

- Fiscal research and qualified review (FIS) are **paused by the owner (2026-12-10)**. S2 builds the fiscal parts as configurable and unvalidated. Review still gates pilot go-live with real customers (REL-15), not development.
- Hardware choice (UD-08) blocks SPK-06…SPK-10 (printing, drawer, ₱ glyph, status) and S4 qualification.
- The packaging spike SPK-01 (native SQLite in NSIS on a clean VM), SPK-03 (commit durability), SPK-12 (installer lifecycle) and SPK-14 (upgrade path) block S1 acceptance.
- Code signing (UD-09) blocks the pilot installer, not development.

## 8. Pilot discovery questions (ask the pilot merchant)

1. VAT-registered or not? Current BIR registration status of the store and any existing cash register/POS.
2. Typical daily transaction count, SKU count, and peak queue length.
3. Do you sell by the piece from packs? By weight? Items without barcodes (and how are they priced)?
4. Do you extend credit (listahan)? How is it tracked today?
5. Senior/PWD/solo-parent customers: how often, and which items?
6. Which e-wallets do customers use, and how do you check a payment arrived today?
7. Existing PC, printer, scanner and drawer models; power reliability (brownouts, UPS?).
8. Who opens and closes the store, and who handles cash counts?
9. Do you need receipts for every sale, or only on request (subject to fiscal rules)?
10. Supplier deliveries: how often, and is stock counted on receipt?
