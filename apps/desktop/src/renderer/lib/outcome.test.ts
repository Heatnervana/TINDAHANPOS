// Review fix: the setup screen must handle a replayed result, and must not say "nothing was saved"
// when it cannot know (contracts/commands.md § redaction, § envelope codes).
import { describe, expect, it } from 'vitest';
import { errorText } from './pos.ts';
import { readCreated } from './outcome.ts';

describe('readCreated', () => {
  it('returns the recovery code from a first answer', () => {
    expect(readCreated({ storeId: 'x', recoveryCode: 'ABCDE-FGHJK-MNPQR-STVWX' })).toEqual({
      kind: 'created',
      recoveryCode: 'ABCDE-FGHJK-MNPQR-STVWX',
    });
  });

  it('recognises a replay, which carries no code', () => {
    expect(readCreated({ replayed: true, recoveryCodeShown: true })).toEqual({
      kind: 'alreadyCreated',
    });
  });
});

describe('errorText', () => {
  it('does not claim nothing was saved when the service did not answer', () => {
    const text = errorText({ code: 'SERVICE_UNAVAILABLE', message: '', retryable: true });
    expect(text).not.toMatch(/nothing was saved/i);
    expect(text).toMatch(/try again/i);
  });

  it('says nothing was saved for an internal error (the transaction rolled back)', () => {
    expect(errorText({ code: 'INTERNAL', message: '', retryable: true })).toMatch(
      /nothing was saved/i,
    );
  });
});
