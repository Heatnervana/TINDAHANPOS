// Thin helpers over the preload bridge. Write commands get an opId per user intent: a retry after a
// retryable failure reuses it (the service then never repeats the effect), anything else gets a new one.
// While someone is signed in, every request carries the session token (kept in memory only).
import { newUuidV7, type CommandError, type ResponseEnvelope } from '@tindahanpos/contracts';
import { canonicalJson } from '@tindahanpos/domain';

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

/** Plain words for every rejection code (T069a, FR-061). */
export { errorText } from '../messages/en.ts';
