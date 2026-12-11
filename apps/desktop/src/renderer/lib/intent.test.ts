// One user intent, one opId per request (Phase 6–7 review): a retry of the same request reuses the
// opId; a retry that changes the payload is another request with its own opId.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Intent } from './pos.ts';

const busy = {
  status: 'error',
  error: { code: 'SERVICE_UNAVAILABLE', message: 'x', retryable: true },
};

function stubBridge(answers: unknown[]) {
  const sent: Array<{ opId: string; payload: unknown }> = [];
  vi.stubGlobal('window', {
    pos: {
      invoke: (request: { opId: string; payload: unknown }) => {
        sent.push(request);
        return Promise.resolve(answers.shift() ?? { status: 'ok', result: {} });
      },
    },
  });
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

describe('Intent', () => {
  it('reuses the opId for the same request after a retryable error, then starts afresh', async () => {
    const sent = stubBridge([busy]);
    const intent = new Intent();
    await intent.send('settings.update', { idleLockMinutes: 7 });
    await intent.send('settings.update', { idleLockMinutes: 7 });
    await intent.send('settings.update', { idleLockMinutes: 7 });
    expect(sent[0]!.opId).toBe(sent[1]!.opId);
    expect(sent[2]!.opId).not.toBe(sent[1]!.opId);
  });

  it('a retry with another payload gets a new opId', async () => {
    const sent = stubBridge([busy]);
    const intent = new Intent();
    await intent.send('audit.export', { destinationPath: 'C:\\a\\audit-1.csv' });
    await intent.send('audit.export', { destinationPath: 'C:\\a\\audit-2.csv' });
    expect(sent[1]!.opId).not.toBe(sent[0]!.opId);
  });
});
