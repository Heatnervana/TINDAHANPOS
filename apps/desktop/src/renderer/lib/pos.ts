// Thin helpers over the preload bridge. Write commands get an opId per user intent: a retry after a
// retryable failure reuses it (the service then never repeats the effect), anything else gets a new one.
import { newUuidV7, type CommandError, type ResponseEnvelope } from '@tindahanpos/contracts';

export type Outcome<T> = { ok: true; result: T } | { ok: false; error: CommandError };

function outcome<T>(response: ResponseEnvelope): Outcome<T> {
  return response.status === 'ok'
    ? { ok: true, result: response.result as T }
    : { ok: false, error: response.error };
}

export async function query<T>(
  type: string,
  payload: Record<string, unknown> = {},
): Promise<Outcome<T>> {
  return outcome<T>(await window.pos.invoke({ type, v: 1, payload }));
}

/** One user intent. `send` reuses the opId until the service gives a final answer. */
export class Intent {
  private opId = newUuidV7();

  async send<T>(type: string, payload: unknown): Promise<Outcome<T>> {
    const result = outcome<T>(await window.pos.invoke({ opId: this.opId, type, v: 1, payload }));
    if (result.ok || !result.error.retryable) this.opId = newUuidV7();
    return result;
  }
}

export interface AppStatus {
  mode: 'noStore' | 'ready' | 'training' | 'recovery' | 'upgradeFailed';
  store?: { storeId: string; kind: 'real' | 'training'; businessName: string };
  appVersion: string;
  schemaVersion: number | null;
  diskState: 'ok' | 'warning' | 'critical';
}

export interface UserSummary {
  userId: string;
  displayName: string;
  role: 'owner' | 'manager' | 'cashier';
  secretKind: 'pin' | 'password';
}

/** Plain words for the codes a person can act on; anything else falls back to the service message. */
export function errorText(error: CommandError): string {
  switch (error.code) {
    case 'SERVICE_UNAVAILABLE':
      // The request may or may not have been carried out; retrying with the same opId is safe.
      return 'The store service did not answer. Try again: it will not be done twice.';
    case 'INTERNAL':
      return 'Something went wrong in the store service. Nothing was saved. Try again.';
    case 'DISK_CRITICAL':
      return 'The disk is almost full. Free some space, then try again. Nothing was saved.';
    case 'ALREADY_SET_UP':
      return 'This PC already has a store. Restart the app to sign in to it.';
    case 'TRAINING_UNAVAILABLE':
      return 'The training store is not available on this PC.';
    default:
      return error.message;
  }
}
