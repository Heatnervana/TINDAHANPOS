// research R-5: scrypt N=2^15 r=8 p=1, 16-byte salt, 32-byte key, parameters inside the encoding.
// (T036 extends this with the sign-in delay policy.)
import { describe, expect, it } from 'vitest';
import { hashSecret, newRecoveryCode, normalizeRecoveryCode, verifySecret } from '../src/index.ts';

describe('secret hashing', () => {
  it('encodes algorithm, parameters, salt and key, and verifies only the right secret', () => {
    const encoded = hashSecret('correct horse');
    const parts = encoded.split('$');
    expect(parts.slice(0, 4)).toEqual(['scrypt', '15', '8', '1']);
    expect(Buffer.from(parts[4] ?? '', 'base64')).toHaveLength(16);
    expect(Buffer.from(parts[5] ?? '', 'base64')).toHaveLength(32);
    expect(verifySecret('correct horse', encoded)).toBe(true);
    expect(verifySecret('correct horsE', encoded)).toBe(false);
    expect(verifySecret('', encoded)).toBe(false);
  });

  it('salts every hash', () => {
    expect(hashSecret('1234')).not.toBe(hashSecret('1234'));
  });

  it('refuses malformed or weakened encodings instead of throwing', () => {
    expect(verifySecret('x', 'plain-text')).toBe(false);
    expect(verifySecret('x', 'scrypt$4$1$1$AAAA$AAAA')).toBe(false); // below the minimum cost
  });

  it('refuses costs far above the current parameters (a tampered row must not exhaust memory)', () => {
    const [, , , , salt, key] = hashSecret('pw-12345').split('$');
    const started = performance.now();
    expect(verifySecret('pw-12345', `scrypt$20$32$4$${salt}$${key}`)).toBe(false);
    expect(verifySecret('pw-12345', `scrypt$15$64$1$${salt}$${key}`)).toBe(false);
    expect(verifySecret('pw-12345', `scrypt$15$8$8$${salt}$${key}`)).toBe(false);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('recovery codes', () => {
  it('are 4 groups of 5 Crockford base32 characters (100 bits)', () => {
    const code = newRecoveryCode();
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){3}$/);
    expect(newRecoveryCode()).not.toBe(code);
  });

  it('accept the code typed loosely (case, spaces, dashes, O/I/L look-alikes)', () => {
    expect(normalizeRecoveryCode(' abcde-fghjk mnpqr-stvwx ')).toBe('ABCDEFGHJKMNPQRSTVWX');
    expect(normalizeRecoveryCode('O0I1L')).toBe('00111');
  });
});
