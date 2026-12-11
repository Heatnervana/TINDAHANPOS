// T067 / US8: the automated secret scanner for support bundles (AC-801, FR-051). It looks for what
// must never leave the PC: secrets given to it (the passwords and PINs a test used), secret hashes,
// recovery codes, values under secret-like keys, session tokens and Windows profile paths (they name
// the PC's user). Usage: `node tools/scan-bundle.ts <bundle.json> [--secret <value>]...`; exit 1 when
// anything is found. Later slices add customer data rules here.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export interface ScanFinding {
  rule: string;
  /** Where in the text (character offset), never the value itself. */
  at: number;
}

const CROCKFORD = '[0-9A-HJKMNP-TV-Z]';
const RULES: Array<{ rule: string; re: RegExp }> = [
  { rule: 'secret-hash', re: /scrypt\$\d+\$\d+\$\d+\$/g },
  {
    rule: 'recovery-code',
    re: new RegExp(`(?<![0-9A-Z])${CROCKFORD}{5}(-${CROCKFORD}{5}){3}(?![0-9A-Z])`, 'g'),
  },
  {
    rule: 'recovery-code-compact',
    re: new RegExp(`(?<![0-9A-Za-z])${CROCKFORD}{20}(?![0-9A-Za-z])`, 'g'),
  },
  // Log lines are JSON stored as JSON strings in the bundle, so quotes and backslashes can be
  // escaped any number of times: `\\*"` and `\\+` accept every level (review F2).
  {
    rule: 'secret-field',
    re: /\\*"(secret|password|newPassword|pin|token|session|recoveryCode|newRecoveryCode|secret_hash|code_hash|demoSecret)\\*"\s*:\s*\\*"(?!\\*")/gi,
  },
  {
    rule: 'profile-path',
    re: /[A-Za-z]:(?:\\+|\/)Users(?:\\+|\/)(?!(?:Public|Default)(?:[\\/"]|$)|%)[^\\/"%\r\n]+/gi,
  },
];

/** A value as it reads in the bundle: raw, escaped once (JSON) and twice (a log line). */
function forms(value: string): string[] {
  const once = JSON.stringify(value).slice(1, -1);
  const twice = JSON.stringify(once).slice(1, -1);
  return [...new Set([value, once, twice])];
}

/** Every finding in `text`; `secrets` are exact values that must not appear (case-sensitive). */
export function scanBundle(text: string, secrets: readonly string[] = []): ScanFinding[] {
  const found: ScanFinding[] = [];
  const seen = new Set<number>();
  for (const secret of secrets) {
    if (secret.length < 4) continue; // too short to search for without false alarms
    for (const form of forms(secret)) {
      let at = text.indexOf(form);
      while (at !== -1) {
        if (!seen.has(at)) found.push({ rule: 'known-secret', at });
        seen.add(at);
        at = text.indexOf(form, at + 1);
      }
    }
  }
  for (const { rule, re } of RULES) {
    for (const m of text.matchAll(re)) found.push({ rule, at: m.index });
  }
  return found.sort((a, b) => a.at - b.at);
}

function main(argv: string[]): number {
  const [file, ...rest] = argv;
  if (!file) {
    console.error('usage: node tools/scan-bundle.ts <bundle.json> [--secret <value>]...');
    return 2;
  }
  const secrets: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--secret' && rest[i + 1] !== undefined) secrets.push(rest[++i]!);
  }
  const findings = scanBundle(readFileSync(file, 'utf8'), secrets);
  for (const f of findings) console.log(`${f.rule} at ${f.at}`);
  console.log(findings.length === 0 ? 'clean' : `${findings.length} finding(s)`);
  return findings.length === 0 ? 0 : 1;
}

// pathToFileURL encodes spaces as import.meta.url does ("POS SYSTEM", review F3).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
