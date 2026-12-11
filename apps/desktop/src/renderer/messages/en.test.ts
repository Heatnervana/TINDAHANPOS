// S1/T069a (FR-061): every rejection code has a plain-language message that says what happened and
// what to do next. The developer text in `error.message` is never shown to people.
import { ERROR_CODES, type CommandError, type ErrorCode } from '@tindahanpos/contracts';
import { describe, expect, it } from 'vitest';
import { errorText, MESSAGES, messageFor } from './en.ts';

const DEV_TEXT = 'DEV-ONLY payload.lines.0.qtyMilli: Too small';
const err = (code: ErrorCode, details?: Record<string, unknown>): CommandError => ({
  code,
  message: DEV_TEXT,
  retryable: false,
  ...(details ? { details } : {}),
});

// Details the service sends for some codes, so each message is also checked with them filled in.
const SAMPLE_DETAILS: Partial<Record<ErrorCode, Record<string, unknown>>> = {
  LOCKED_OUT: { retryAfterSec: 90 },
  BARCODE_TAKEN: { productName: 'Test Pancit Noodles' },
  SHIFT_ALREADY_OPEN: { name: 'Nena Santos', openedUtc: '2026-12-11T00:30:00.000Z' },
  TOTAL_CHANGED: { net: 10080 },
  VALIDATION: { field: 'piecePrice' },
};

const TECHNICAL =
  /sqlite|exception|stack|undefined|null|NaN|\bopId\b|payload|schema|\bJSON\b|\bid\b|uuid/i;
const CODE_LIKE = /\b[A-Z]{2,}_[A-Z_]+\b/;

describe('message catalogue (T069a, FR-061)', () => {
  it('has exactly one entry for every rejection code', () => {
    expect(Object.keys(MESSAGES).sort()).toEqual([...ERROR_CODES].sort());
  });

  for (const code of ERROR_CODES) {
    for (const details of [undefined, SAMPLE_DETAILS[code]].filter((d, i) => i === 0 || d)) {
      it(`${code}${details ? ' with details' : ''}: says what happened and what to do`, () => {
        const m = messageFor(err(code, details));
        for (const part of [m.happened, m.next]) {
          expect(part.trim().length).toBeGreaterThan(3);
          expect(part).toMatch(/[.!]$/);
          expect(part).not.toMatch(TECHNICAL);
          expect(part).not.toMatch(CODE_LIKE);
        }
        const text = errorText(err(code, details));
        expect(text).toBe(`${m.happened} ${m.next}`);
        expect(text).not.toContain('DEV-ONLY');
      });
    }
  }

  it('fills in the details the service sends', () => {
    expect(errorText(err('LOCKED_OUT', { retryAfterSec: 90 }))).toContain('2 minutes');
    expect(errorText(err('LOCKED_OUT', { retryAfterSec: 20 }))).toContain('20 seconds');
    expect(errorText(err('BARCODE_TAKEN', { productName: 'Test Rice' }))).toContain('Test Rice');
    expect(errorText(err('TOTAL_CHANGED', { net: 10080 }))).toContain('₱100.80');
    expect(
      errorText(err('SHIFT_ALREADY_OPEN', { name: 'Nena', openedUtc: '2026-12-11T00:30:00.000Z' })),
    ).toContain('Nena since 08:30');
  });

  it('names a known field in words, and never shows a raw field path', () => {
    expect(errorText(err('VALIDATION', { field: 'piecePrice' }))).toContain('piece price');
    const text = errorText(err('VALIDATION', { field: 'lines.3.unit' }));
    expect(text).not.toContain('lines.3');
  });

  it('keeps the wording the e2e tests and people already rely on', () => {
    expect(errorText(err('BAD_CREDENTIALS'))).toBe('That PIN or password is not right. Try again.');
    expect(errorText(err('BAD_RECOVERY_CODE'))).toContain('That recovery code does not work');
  });
});
