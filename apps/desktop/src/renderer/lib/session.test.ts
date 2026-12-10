// The words the window shows for sessions and sign-in problems (AC-204, AC-205, AC-207).
import { describe, expect, it } from 'vitest';
import { errorText } from './pos.ts';
import { sessionNotice } from './session-notice.ts';

describe('session notices', () => {
  it('explains a restart, a deactivation and a reset, and stays quiet for sign-out and switch', () => {
    expect(sessionNotice('restart')).toBe('The system restarted. Please sign in again.');
    expect(sessionNotice('deactivated')).toMatch(/turned off/);
    expect(sessionNotice('secret_reset')).toMatch(/reset/);
    expect(sessionNotice('signout')).toBeNull();
    expect(sessionNotice('switch')).toBeNull();
    expect(sessionNotice(undefined)).toBeNull();
  });
});

describe('sign-in errors', () => {
  it('tells how long to wait after too many wrong tries, never the secret', () => {
    const wait = (s: number) =>
      errorText({
        code: 'LOCKED_OUT',
        message: 'x',
        retryable: true,
        details: { retryAfterSec: s },
      });
    expect(wait(30)).toBe('Too many wrong tries. Wait 30 seconds, then try again.');
    expect(wait(240)).toBe('Too many wrong tries. Wait 4 minutes, then try again.');
    expect(errorText({ code: 'BAD_CREDENTIALS', message: 'x', retryable: false })).toBe(
      'That PIN or password is not right. Try again.',
    );
  });
});
