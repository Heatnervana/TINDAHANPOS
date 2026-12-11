// Thin helpers over the preload bridge. Write commands get an opId per user intent: a retry after a
// retryable failure reuses it (the service then never repeats the effect), anything else gets a new one.
// While someone is signed in, every request carries the session token (kept in memory only).
import { newUuidV7, type CommandError, type ResponseEnvelope } from '@tindahanpos/contracts';
import { canonicalJson, formatPeso, manilaBusinessTime } from '@tindahanpos/domain';

export type Outcome<T> = { ok: true; result: T } | { ok: false; error: CommandError };

let token: string | null = null;
const problemListeners = new Set<(error: CommandError) => void>();

/** The session token from auth.signIn / auth.unlock; null when signed out. */
export function setSessionToken(next: string | null): void {
  token = next;
}

export const hasSession = (): boolean => token !== null;

/** Called when the service says the session is locked or has ended (the app shows the right screen). */
export function onSessionProblem(listener: (error: CommandError) => void): () => void {
  problemListeners.add(listener);
  return () => problemListeners.delete(listener);
}

function outcome<T>(response: ResponseEnvelope): Outcome<T> {
  if (response.status === 'ok') return { ok: true, result: response.result as T };
  const code = response.error.code;
  if (
    token &&
    (code === 'SESSION_LOCKED' || code === 'SESSION_ENDED' || code === 'NOT_SIGNED_IN')
  ) {
    for (const listener of problemListeners) listener(response.error);
  }
  return { ok: false, error: response.error };
}

const withSession = () => (token ? { session: token } : {});

export async function query<T>(
  type: string,
  payload: Record<string, unknown> = {},
): Promise<Outcome<T>> {
  return outcome<T>(await window.pos.invoke({ type, v: 1, payload, ...withSession() }));
}

/**
 * One user intent. `send` reuses the opId until the service gives a final answer, but only for the
 * same request: a retry that changes the payload (a new approval, another file name) is another
 * request and gets a new opId, so the service never sees one opId with two payloads (review 6/7).
 */
export class Intent {
  private opId = newUuidV7();
  private sent: string | null = null;

  async send<T>(type: string, payload: unknown): Promise<Outcome<T>> {
    const request = canonicalJson({ type, payload });
    if (this.sent !== null && this.sent !== request) this.opId = newUuidV7();
    this.sent = request;
    const result = outcome<T>(
      await window.pos.invoke({ opId: this.opId, type, v: 1, payload, ...withSession() }),
    );
    if (result.ok || !result.error.retryable) {
      this.opId = newUuidV7();
      this.sent = null;
    }
    return result;
  }
}

/** A user intent that is sent once (lock, sign-out). */
export const sendOnce = <T>(type: string, payload: unknown = {}) =>
  new Intent().send<T>(type, payload);

/** Why no store is open (contracts/commands.md, app.status). */
export interface StartProblem {
  reason:
    | 'storeMissing'
    | 'configUnreadable'
    | 'busy'
    | 'diskFull'
    | 'unwritable'
    | 'unreadable'
    | 'integrity'
    | 'checksum'
    | 'newerSchema'
    | 'storeMismatch'
    | 'diskSpace'
    | 'snapshot'
    | 'migration'
    | 'startFailed';
  storeFile?: string;
  snapshotPath?: string;
  freeBytesNeeded?: number;
  fromVersion?: number;
  toVersion?: number;
}

export interface AppStatus {
  /** `starting`: the store is being opened (and upgraded, after an app update). */
  mode: 'starting' | 'noStore' | 'ready' | 'training' | 'recovery' | 'refused' | 'upgradeFailed';
  store?: { storeId: string; kind: 'real' | 'training'; businessName: string };
  appVersion: string;
  schemaVersion: number | null;
  diskState: 'ok' | 'warning' | 'critical';
  problem?: StartProblem;
  /** The audit history failed its check in this run (AC-403). */
  auditIntegrity?: { firstBadSeq: number };
}

export type Role = 'owner' | 'manager' | 'cashier';

export interface UserSummary {
  userId: string;
  displayName: string;
  role: Role;
  secretKind: 'pin' | 'password';
}

export const ROLE_TEXT: Record<Role, string> = {
  owner: 'Owner',
  manager: 'Manager',
  cashier: 'Cashier',
};

export interface SessionInfo {
  token: string;
  userId: string;
  role: Role;
  expiresIdleMinutes: number;
}

/** What the app knows about the person signed in on this window. */
export interface SignedIn {
  session: SessionInfo;
  user: UserSummary;
  permissions: string[];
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
    case 'BAD_CREDENTIALS':
      return 'That PIN or password is not right. Try again.';
    case 'LOCKED_OUT': {
      const wait = Number(error.details?.['retryAfterSec'] ?? 0);
      return `Too many wrong tries. Wait ${wait > 60 ? `${Math.ceil(wait / 60)} minutes` : `${wait} seconds`}, then try again.`;
    }
    case 'PERMISSION_DENIED':
      return 'Your role cannot do this. Ask the owner.';
    case 'USERNAME_TAKEN':
      return 'Someone already uses this username. Pick another one.';
    case 'NOT_SIGNED_IN':
    case 'SESSION_ENDED':
      return 'You are signed out. Sign in again.';
    case 'SESSION_LOCKED':
      return 'The screen is locked. Unlock it first.';
    case 'APPROVER_NOT_PERMITTED':
      return 'This person cannot approve it. Ask a manager or the owner.';
    case 'SELF_APPROVAL':
      return 'Another person must approve it.';
    case 'APPROVAL_EXPIRED':
      return 'The approval ran out (it lasts one minute). Ask again.';
    case 'APPROVAL_USED':
      return 'That approval was already used. Ask again.';
    case 'BAD_RECOVERY_CODE':
      return 'That recovery code does not work. Check each character and try again.';
    case 'APPROVAL_INVALID':
      return 'The approval does not match this change. Ask again.';
    // S2 First Sale (spec FR-060: say what happened and what to do)
    case 'NOT_FOUND':
      return 'That record was not found. Refresh and try again.';
    case 'BARCODE_TAKEN': {
      const name = error.details?.['productName'];
      return `This barcode is already used${typeof name === 'string' ? ` by ${name}` : ''}. Use another code or change that product first.`;
    }
    case 'OPENING_STOCK_LOCKED':
      return 'Opening stock can only be entered before the product has any stock movement.';
    case 'SHIFT_ALREADY_OPEN': {
      const name = error.details?.['name'];
      const at = error.details?.['openedUtc'];
      const since =
        typeof at === 'string' ? ` since ${manilaBusinessTime(Date.parse(at)).slice(11, 16)}` : '';
      return `A shift is already open${typeof name === 'string' ? ` (${name}${since})` : ''}. Close it first.`;
    }
    case 'SHIFT_CLOSED':
      return 'This shift is already closed.';
    case 'NO_OPEN_SHIFT':
      return 'There is no open shift. Open a shift first, then complete the sale.';
    case 'SHIFT_NOT_YOURS':
      return 'This shift belongs to someone else. They must close it before you can sell.';
    case 'SHIFT_CHANGED':
      return 'The shift changed while you were selling. Check the shift, then complete the sale again.';
    case 'PRICE_CHANGED':
      return 'A price changed while you were selling. The cart now shows the new prices. Check the total and complete the sale again.';
    case 'PRODUCT_INACTIVE':
      return 'A product in the cart was turned off. Remove it, then complete the sale again.';
    case 'TOTAL_CHANGED': {
      const net = error.details?.['net'];
      return `The total changed${typeof net === 'number' ? ` to ${formatPeso(net)}` : ''} (a setting or product changed). Check it with the customer and complete the sale again.`;
    }
    case 'PAYMENT_SHORT':
      return 'The payment is less than the total. Enter more cash or another payment.';
    case 'PRINT_NOT_RETRYABLE':
      return 'This receipt cannot be printed again as an original. Use Reprint instead.';
    default:
      return error.message;
  }
}
