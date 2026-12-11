// FR-035 wording rules (spec S2; research R-213): the one shared list. Changing it is a spec change.
// Receipts, screens and settings must not claim an official or compliant document.

/** (a) The only allowed text that mentions these words: the receipt disclaimer of FR-033, verbatim. */
export const RECEIPT_DISCLAIMER = 'THIS IS NOT AN OFFICIAL RECEIPT OR INVOICE';

/** (b) Matched case-insensitive and whole-word on the text that is left after the allowlist. */
export const WORDING_DENYLIST: readonly RegExp[] = [
  /\bofficial\s+receipts?\b/i,
  /\b(?:sales\s+)?invoices?\b/i,
  /\bVAT\s+Reg(?:istered)?\.?\s+TIN\b/i,
  /\bPTU\b/i,
  /\bMIN\b\s*(?::|#|\d)/i,
  /\bBIR\b/i,
  /\baccredit(?:ed|ation)\b/i,
  /\bcomplian(?:t|ce)\b/i,
];

/** The denylist matches left in a text after the allowlist is removed (empty = allowed). */
export function wordingViolations(text: string): string[] {
  // A receipt may wrap the disclaimer over lines, so whitespace is collapsed first.
  const rest = text.replace(/\s+/g, ' ').split(RECEIPT_DISCLAIMER).join(' ');
  const found: string[] = [];
  for (const re of WORDING_DENYLIST) {
    const m = re.exec(rest);
    if (m) found.push(m[0]);
  }
  return found;
}
