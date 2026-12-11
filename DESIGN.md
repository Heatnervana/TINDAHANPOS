---
name: TindahanPOS
description: Offline checkout and back-office for Philippine sari-sari stores and mini groceries
colors:
  paper: "oklch(99.5% 0.003 100)"
  paper-2: "oklch(97% 0.004 100)"
  paper-3: "oklch(94% 0.006 100)"
  ink: "oklch(16% 0 0)"
  ink-2: "oklch(28% 0 0)"
  muted: "oklch(44% 0 0)"
  rule: "oklch(89% 0.004 100)"
  rule-2: "oklch(93.5% 0.003 100)"
  field: "oklch(62% 0 0)"
  accent: "oklch(50% 0.095 188)"
  accent-ink: "oklch(99.5% 0.003 100)"
  accent-soft: "oklch(93% 0.05 190)"
  accent-soft-ink: "oklch(27% 0.045 190)"
  focus: "oklch(50% 0.095 188)"
  danger: "oklch(48% 0.17 27)"
  danger-soft: "oklch(94% 0.035 27)"
  danger-soft-ink: "oklch(36% 0.13 27)"
  warning-soft: "oklch(94% 0.07 88)"
  warning-soft-ink: "oklch(36% 0.08 70)"
  training: "oklch(93% 0.10 95)"
typography:
  body:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "13.5px"
    fontWeight: 400
    lineHeight: 1.35
  heading:
    fontFamily: "Segoe UI Variable Display, Segoe UI, system-ui, sans-serif"
    fontSize: "23px"
    fontWeight: 700
    lineHeight: 1.15
  figure:
    fontFamily: "Segoe UI Variable Display, Segoe UI, system-ui, sans-serif"
    fontSize: "19px"
    fontWeight: 600
    lineHeight: 1.2
  total:
    fontFamily: "Segoe UI Variable Display, Segoe UI, system-ui, sans-serif"
    fontSize: "48px"
    fontWeight: 700
    lineHeight: 1
rounded:
  control: "10px"
  well: "12px"
  pill: "999px"
spacing:
  2xs: "4px"
  xs: "8px"
  sm: "12px"
  md: "16px"
  lg: "24px"
  xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.control}"
    height: "40px"
  button-pay:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.control}"
    height: "56px"
  button-secondary:
    backgroundColor: "{colors.paper-2}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "40px"
  button-danger:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.paper}"
    rounded: "{rounded.control}"
    height: "40px"
  input:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "40px"
  shell-bar:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    height: "48px"
---

# Design: TindahanPOS

> **Status: DIRECTION ACCEPTED in principle by the owner (2026-12-10: "light and plain"). Token values stay PROPOSED until the first checkout screen is reviewed.** Once accepted, this file is the rule for every screen. Changes go through a Spec Kit feature or an ADR (see CLAUDE.md). One file is shared: **Hallmark** set the direction and tokens; **Impeccable** (Operate mode) reviews screens against it and does not replace it. On Windows `design.md` and `DESIGN.md` are the same path, so there is only this file.

## System (Hallmark picks)
- Genre: editorial (restrained) · Shape: **app screen** (`sloplint --scope app`)
- Theme: **Ink**, colourway `paper`. It lends palette, radius and surfaces only, never layout or navigation
- Axes: light paper / system grotesk / chromatic teal 188 · posture: restrained
- Screen picks: `Screen · checkout ledger with a totals rail · states: empty cart, scanning, item not found, paying, printing, print failed, locked`
- **Project adaptations of the theme** (recorded on purpose):
  1. The **face is the Windows system face** (Segoe UI Variable, falling back to Segoe UI) instead of Epilogue/Plex. It is installed on every Windows till, so no font file ships and nothing is fetched. It has the **₱ (U+20B1)** glyph and tabular numerals [verify on Win10 in SPK-08's UI counterpart]. Hallmark's app scope allows a familiar system face.
  2. **Semantic danger and warning colours** are added. Ink allows only teal, but a till must signal void/refund/variance and printer trouble. They appear only as state, never as surfaces.
  3. The **shell bar is ink-filled**. This satisfies Impeccable Operate's "committed shell colour" and Ink's "ink band" at once.

## Overview
A notice printed in plain black on white paper, with one teal that means *done / in / pay*. The tool should disappear into the queue at the counter. The signature object is **the ledger**: the cart as a ruled list under a 1px ink rule, with the **amount due set large in tabular figures** beside it. Everything else is standard, familiar controls.

## Colors
### Primary
- **Ink** `{colors.ink}`: text, the shell bar, primary buttons, the ledger's top rule.
- **Teal** `{colors.accent}`: the Pay action, "completed / paid / in stock" state, the focus ring, the current selection. It is never a field and never running text.
### Neutral
- Paper `{colors.paper}` ground; `paper-2` wells, side panels and secondary buttons; `paper-3` tags at rest; rules `rule` and `rule-2`.
### Named Rules
- **State colours are earned.** `danger` only for destructive actions, errors and negative variance. `warning-soft` only for degraded states (printer offline, low stock, disk low). A screen with nothing wrong shows neither.
- **Training store** banner uses `{colors.training}` (Ink's "board" yellow) across the full width, with ink text "TRAINING – not real sales". It is never used elsewhere.
- **Hueless ink is deliberate**: sloplint gate 22 (zero-chroma neutrals) is waived, as the Ink theme prescribes: `waive 22 · ink and greys at zero chroma · a notice board is printed in plain black`.
- **Contrast** targets WCAG 2.2 AA: text ≥ 4.5:1, large figures and UI parts ≥ 3:1. The danger and warning pairs must be verified with Hallmark's contrast gate before acceptance.

## Typography
- One family. Body 16px/1.45 in `ink-2`; labels, table heads and meta at 13.5px in `muted`, sentence case, untracked.
- Scale ratio 1.2 (app scope, no fluid sizes): 13.5 · 16 · 19 · 23 · 28 · 33, plus the **total** at 48px (checkout only).
- **All money and quantities use `font-variant-numeric: tabular-nums`** and are right-aligned in columns. Money always displays as `₱1,234.50`, with negatives as `−₱12.00` (true minus) and never in red alone.
- Headings use weight 700, not size jumps. There is no display face on buttons, labels or data.

## Layout
- **Baseline display 1366×768 at 100–150% scaling.** Nothing essential sits below the fold at 1366×768 on the checkout screen.
- **Shell**: a 48px ink top bar with store, register, cashier, shift state, printer state, clock and lock. Back-office areas use a top-level tab row. There are fewer than 7 destinations, so there is **no sidebar**.
- **Checkout**: the ledger (≈62% width) on the left; on the right a rail with the totals well, tender entry and the actions. The scan/search field is pinned above the ledger and **owns focus by default**. Every dialog returns focus to it on close.
- Back office: tables before cards; filters above what they scope, in one row; at most one container recipe (`paper-2` well with a 1px rule).

## Elevation & Depth
Flat paper. A shadow (`0 20px 40px oklch(20% 0 0 / 0.16)`) appears only under something floating: a menu, a dialog or the override prompt. Never under a surface at rest.

## Shapes
Radius 10px on controls and inputs, 12px on wells, pills on state tags. Hairline 1px rules; the ledger and tables open on a 1px **ink** rule.

## Components
### Buttons
- Primary: ink fill, paper text, 40px. **Pay**: teal, 56px, one per screen. Secondary: `paper-2` with a 1px rule. Danger: only inside a confirmation of a destructive action.
- Each button that has a keyboard shortcut shows it as a quiet suffix chip (e.g. `Pay  F12`). This is a hint, not a function-key bar.
- Hit target ≥ 44px. Checkout actions are 48–56px for touch-capable tills.
### Inputs / Fields
40px, a 1px `field` border (3:1 or more against `paper` and `paper-2`, WCAG 1.4.11; added 2026-12-11 after the S1 accessibility review, while token values are still PROPOSED), and a 2px teal **focus ring with a 2px offset**, always visible. The error message sits under the field in `danger-soft-ink` with an icon and text, never colour alone.
### Ledger rows (cart, sale lines)
Name (600) · unit/qty · unit price · line total, all right-aligned in tabular numerals. The selected row has a `accent-soft` background. A removed or voided line is struck through and kept visible until the sale ends.
### Tags
State only: `paper-3` rest; `accent-soft` in or paid; `warning-soft` degraded; `danger-soft` failed or void.
### Dialogs
A dialog is the last resort. Inline first, then disclosure. The **manager override** is a compact dialog: approver tile, password, reason, Approve / Cancel. It traps focus and closes on Esc.
### Keyboard map (proposal; confirmed in the S2 spec)
| Key | Action |
|---|---|
| Enter (from scanner or typing) | Add the scanned or searched item |
| F2 | Focus search |
| F3 / `*` | Quantity for the selected line |
| F4 | Discount (permission-checked) |
| F8 / F9 | Hold cart / recall held |
| F12 | Pay |
| Esc | Close dialog / cancel the current step (never the sale) |
| Ctrl+L | Lock |
| Ctrl+Shift+R | Reprint the last receipt (marked REPRINT) |

### Required states (every data region)
Loading (a skeleton in the shape of the content) · Empty (what belongs here plus the one action that fills it) · Error (what broke and what to do) · Full. Plus, where they apply: **permission denied** (with "Ask a manager"), **printer failure** (the sale is complete; Reprint), **recovery mode**, **disk low**, **locked**, **training**, and in future LAN mode **store host unreachable** (cart kept, checkout paused).

## Do's and Don'ts
- **Do** keep the scan field focused. Return focus after every action. Accept scanner input at any moment the cart is visible.
- **Do** show the amount due before payment and the change after it, at total size.
- **Don't** use decorative motion. Motion is state only: ≤ 150ms, and nothing under `prefers-reduced-motion`.
- **Don't** invent business metrics, trend arrows or dashboard stat tiles nobody measured.
- **Don't** load fonts, icons or images from the network. The icon set is bundled locally (Lucide, ISC licence, proposed).
- **Don't** use red alone, or colour alone, to carry meaning.
- **Don't** write marketing composition (heroes, eyebrows, tracked caps) on working screens.

## Exports
Tokens are emitted to `apps/desktop/src/renderer/styles/tokens.css` and a Tailwind v4 `@theme` block during S1 scaffolding (tasks T006 and T042c; styling waits for DESIGN.md acceptance). That CSS becomes the source of truth, and this file is updated from it. Hallmark check: `node .claude/skills/hallmark/scripts/sloplint.mjs <files> --scope app` at design milestones. Impeccable: `critique`, `audit`, `harden` and `polish` against this file.
