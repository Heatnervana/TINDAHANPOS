// The window and the service must hash an approved payload identically, or every approval would be
// refused as APPROVAL_INVALID. The expected value is SHA-256 of the canonical subject, computed with
// Node's crypto (the service's way): {"operation":"settings.update","payload":{"idleLockMinutes":7}}.
import { approvalSubject } from '@tindahanpos/domain';
import { describe, expect, it } from 'vitest';
import { approvalHash } from './approval.ts';

describe('approvalHash', () => {
  it('equals the service hash, ignoring approvalId and key order', async () => {
    expect(approvalSubject('settings.update', { idleLockMinutes: 7, approvalId: 'x' })).toBe(
      '{"operation":"settings.update","payload":{"idleLockMinutes":7}}',
    );
    expect(await approvalHash('settings.update', { idleLockMinutes: 7, approvalId: 'x' })).toBe(
      '0188604af82afe57001775dd06ab82965ed8cb8309baef3a382f4121dd6f612b',
    );
    expect(await approvalHash('audit.query', { b: 1, a: 2, page: 3 })).toBe(
      await approvalHash('audit.query', { a: 2, b: 1, page: 0 }),
    );
  });
});
