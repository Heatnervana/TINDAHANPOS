<!--
Sync Impact Report
Version change: unratified template → 1.0.0 (initial adoption)
Modified principles: none
Added principles: Transaction Accuracy, Accountable Access and Audit History,
  Payment and Customer Data Protection, Recovery and Reconciliation, Cashier Usability
Added sections: Operating Constraints, Development Workflow
Removed sections: none
Follow-up TODOs: none
-->

# POS SYSTEM Constitution

## Core Principles

### I. Transaction Accuracy

- The application MUST calculate totals using integer minor units or exact decimal arithmetic.
  Each transaction MUST record its currency. Receipts and reports MUST use the recorded amounts
  and apply the defined rounding rules when deriving totals.
- A completed sale MUST preserve the quantities, prices, discounts, taxes, and tender amounts
  used at the time. Later catalog or tax changes MUST leave historical amounts intact.
- Refunds and voids MUST reference the original transaction and record the affected amounts.
  The system MUST enforce the remaining refundable amount across repeated or concurrent requests.

### II. Accountable Access and Audit History

- Every protected operation MUST enforce the acting person's permissions where the operation
  executes. Access to refunds, voids, manual price overrides, and cash adjustments MUST be
  explicitly granted by role.
- Financial adjustments MUST record the actor, timestamp, reason, and affected transaction or
  register. Completed transactions and their audit history MUST be protected from direct edits
  and deletion through ordinary operational access. Corrections MUST create a linked record.

### III. Payment and Customer Data Protection

- If card payments are introduced, card entry and processing MUST use a payment provider or
  integrated payment terminal. POS storage, logs, and exports MUST exclude full card numbers,
  security codes, and PINs. Provider references and masked display values may be retained.
- Customer information MUST be limited to fields with a defined operational purpose. Exports and
  logs MUST omit credentials and secrets. Access to customer data and exports MUST be restricted
  to roles with an operational need.

### IV. Recovery and Reconciliation

- Checkout and refund operations MUST be safe to retry after a timeout, interruption, or double
  submission. Retrying the same operation MUST avoid duplicate charges, refunds, sales, and
  associated inventory movements.
- Related local records MUST be committed together or recovered to a consistent state. When an
  external payment outcome is unknown, the sale MUST remain pending until reconciliation
  confirms the outcome.
- Where cash or electronic settlement is supported, operators MUST be able to reconcile totals
  from recorded transactions and adjustments and identify unresolved differences.

### V. Cashier Usability

- Checkout MUST show the amount due before payment and clearly distinguish confirmed, pending,
  and failed outcomes. A final receipt MUST correspond to a confirmed sale.
- Errors MUST preserve recoverable cart data and tell the cashier what to do next. Checkout
  controls MUST have accessible names, visible focus, and keyboard access.

## Operating Constraints

- Specifications that affect money MUST define currency precision, rounding, and applicable tax
  and discount rules. Financial reports MUST use the configured business date and timezone and
  remain traceable to their transaction records.
- If inventory is tracked, sales, returns, and manual adjustments MUST record stock movements
  that can be traced to their source. A financial adjustment MUST affect available stock only
  when its defined return or restocking rule applies.
- If offline checkout is supported, its specification MUST define which tenders are available,
  how pending work is shown, and how synchronization handles conflicts and repeated submissions.
- Before production use, the project MUST document backup frequency and restoration procedures
  for transaction and audit data and verify recovery with a restore test.

## Development Workflow

- Each change MUST define verifiable acceptance criteria before implementation. Changes that
  affect checkout, permissions, or transaction state MUST verify the applicable failure cases,
  including rounding, denied access, duplicate submission, and interrupted payment.
- Reviews MUST record the checks run and their results. Development and verification MUST use
  test accounts and synthetic transaction data.
- Changes to persisted transaction data MUST define a migration and recovery path and verify it
  on representative existing data before release.

## Governance

This constitution governs project specifications, plans, implementation, and reviews. Plans MUST
identify which principles apply, and reviews MUST verify compliance before release. An exception
MUST document its scope, rationale, mitigation, and expiry or removal condition and receive project
owner approval before use.

Each amendment MUST record the proposed change, rationale, and impact on existing features and
receive project owner approval. Record any required migration or compatibility steps and update
the version and amendment date. Use a major version for incompatible changes to governance, a minor
version for added or materially expanded rules, and a patch version for clarifications that preserve
meaning.

**Version**: 1.0.0 | **Ratified**: 2026-12-09 | **Last Amended**: 2026-12-09
