// Secret hashing (research R-5): scrypt from node:crypto, N=2^15 r=8 p=1, 16-byte salt, 32-byte key.
// Encoding: scrypt$<log2 N>$<r>$<p>$<salt b64>$<key b64>, so parameters can be raised later.
// T036 adds the sign-in delay policy on top of this.
import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

const LOG_N = 15;
const R = 8;
const P = 1;
const SALT_BYTES = 16;
const KEY_BYTES = 32;
// Accepted cost range: from a little below today's parameters to a little above them. A stored hash
// outside it (a tampered row) fails instead of making scrypt allocate gigabytes.
const MIN_LOG_N = 14;
const MAX_LOG_N = 17;
const MAX_R = 16;
const MAX_P = 2;
const maxmem = (logN: number, r: number) => 256 * 2 ** logN * r; // 2× scrypt's need

export function hashSecret(secret: string): string {
  const salt = randomBytes(SALT_BYTES);
  const key = scryptSync(secret.normalize('NFC'), salt, KEY_BYTES, {
    N: 2 ** LOG_N,
    r: R,
    p: P,
    maxmem: maxmem(LOG_N, R),
  });
  return ['scrypt', LOG_N, R, P, salt.toString('base64'), key.toString('base64')].join('$');
}

/** Constant-time check. Malformed or weakened encodings simply fail. */
export function verifySecret(secret: string, encoded: string): boolean {
  const parts = encoded.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [logN, r, p] = parts.slice(1, 4).map(Number) as [number, number, number];
  if (
    ![logN, r, p].every(Number.isSafeInteger) ||
    logN < MIN_LOG_N ||
    logN > MAX_LOG_N ||
    r < 1 ||
    r > MAX_R ||
    p < 1 ||
    p > MAX_P
  ) {
    return false;
  }
  const salt = Buffer.from(parts[4] ?? '', 'base64');
  const expected = Buffer.from(parts[5] ?? '', 'base64');
  if (salt.length < SALT_BYTES || expected.length !== KEY_BYTES) return false;
  const actual = scryptSync(secret.normalize('NFC'), salt, KEY_BYTES, {
    N: 2 ** logN,
    r,
    p,
    maxmem: maxmem(logN, r),
  });
  return timingSafeEqual(actual, expected);
}

// Crockford base32: no I, L, O or U, so a code copied by hand is hard to misread.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 20 random symbols (100 bits) shown as XXXXX-XXXXX-XXXXX-XXXXX. */
export function newRecoveryCode(): string {
  const symbols = Array.from({ length: 20 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return symbols.match(/.{5}/g)?.join('-') ?? symbols;
}

/** What is hashed and compared: upper case, separators removed, O→0 and I/L→1. */
export function normalizeRecoveryCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}
