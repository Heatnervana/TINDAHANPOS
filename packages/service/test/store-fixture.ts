// A real store on a real SQLite file, with the full command set and a fake clock (US2 tests).
import { createHash } from 'node:crypto';
import path from 'node:path';
import { newUuidV7, type ServiceEvent } from '@tindahanpos/contracts';
import { openStore, verifyChain, type Db } from '@tindahanpos/store-sqlite';
import {
  createStore,
  createStoreRuntime,
  type PrinterAdapter,
  type StoreRuntime,
} from '../src/index.ts';
import { onCleanup, tempDir } from './helpers.ts';

export const OWNER_PASSWORD = 'owner-pass-1';
export const PASSWORDS = { manager: 'manager-pass-1', manager2: 'manager-pass-2' } as const;
export const PINS = { cashier: '1111', cashier2: '2222' } as const;

export interface FakeClock {
  nowMs: () => number;
  monotonicMs: () => number;
  advance: (ms: number) => void;
  /** The PC clock is set forward or back; the monotonic clock is not. */
  jumpWall: (ms: number) => void;
}

export function fakeClock(start = Date.parse('2026-12-10T01:00:00.000Z')): FakeClock {
  let wall = start;
  let mono = 1_000;
  return {
    nowMs: () => wall,
    monotonicMs: () => mono,
    advance: (ms) => {
      wall += ms;
      mono += ms;
    },
    jumpWall: (ms) => {
      wall += ms;
    },
  };
}

export type Response = {
  opId?: string;
  status: 'ok' | 'rejected' | 'error';
  result?: unknown;
  error?: { code: string; message: string; retryable: boolean; details?: Record<string, unknown> };
};

export function realStore(
  options: { clock?: FakeClock; root?: string; printer?: () => PrinterAdapter } = {},
) {
  const clock = options.clock ?? fakeClock();
  const root = options.root ?? tempDir();
  const { storeId, recoveryCode } = createStore(
    { root, appVersion: '0.1.0+test', clock },
    newUuidV7(),
    {
      business: { name: 'Fixture Store', address: 'Synthetic address' },
      register: { name: 'Counter 1', number: 1 },
      owner: { displayName: 'Olive Owner', username: 'owner1', password: OWNER_PASSWORD },
    },
  );
  return {
    ...attach({ root, storeId, clock, ...(options.printer ? { printer: options.printer } : {}) }),
    recoveryCode,
  };
}

/** Opens the store with a new runtime, as a service (re)start does. */
export function attach({
  root,
  storeId,
  clock,
  verifyAtStart = false,
  printer,
}: {
  root: string;
  storeId: string;
  clock: FakeClock;
  /** Run the startup audit-chain check (AC-403), as the host does after startStore. */
  verifyAtStart?: boolean;
  /** The printer the print queue uses (default: the preview printer). */
  printer?: () => PrinterAdapter;
}) {
  const file = path.join(root, 'stores', storeId, 'store.db');
  const db: Db = openStore(file);
  const events: Array<{ webContentsId: number; event: ServiceEvent }> = [];
  const internalErrors: Array<{ type: string; error: unknown }> = [];
  const runtime: StoreRuntime = createStoreRuntime({
    db,
    kind: 'real',
    deps: { root, appVersion: '0.1.0+test', clock },
    onEvent: (webContentsId, event) => events.push({ webContentsId, event }),
    onInternalError: (type, _opId, error) => internalErrors.push({ type, error }),
    ...(verifyAtStart ? { startupChain: verifyChain(db) } : {}),
    ...(printer ? { printer } : {}),
  });
  let closed = false;
  /** Graceful stop: the runtime ends its sessions, then the file is closed. */
  const close = () => {
    if (closed) return;
    closed = true;
    runtime.close();
    db.close();
  };
  /** Unexpected stop: the file is closed with nothing else run (the process died). */
  const crash = () => {
    if (closed) return;
    closed = true;
    db.close();
  };
  onCleanup(close);

  const send = (request: Record<string, unknown>, webContentsId = 1) =>
    runtime.dispatch(request, { webContentsId }) as Response;
  const w = (type: string, payload: unknown, token?: string, webContentsId = 1) =>
    send(
      { opId: newUuidV7(), type, v: 1, payload, ...(token ? { session: token } : {}) },
      webContentsId,
    );
  const r = (type: string, payload: unknown = {}, token?: string, webContentsId = 1) =>
    send({ type, v: 1, payload, ...(token ? { session: token } : {}) }, webContentsId);

  const ownerId = (
    db.prepare("SELECT user_id FROM app_user WHERE username = 'owner1'").get() as {
      user_id: string;
    }
  ).user_id;

  function signIn(userId: string, secret: string, webContentsId = 1): string {
    const res = w('auth.signIn', { userId, secret }, undefined, webContentsId);
    if (res.status !== 'ok') throw new Error(`sign-in failed: ${JSON.stringify(res.error)}`);
    return (res.result as { session: { token: string } }).session.token;
  }

  function createUser(
    token: string,
    user: { displayName: string; username: string; role: string; secret: string },
    webContentsId = 1,
  ) {
    const res = w('user.create', user, token, webContentsId);
    if (res.status !== 'ok') throw new Error(`user.create failed: ${JSON.stringify(res.error)}`);
    return (res.result as { userId: string }).userId;
  }

  /** Owner, manager, cashier plus a second manager and cashier as targets. */
  function staff() {
    const owner = signIn(ownerId, OWNER_PASSWORD, 99);
    const ids = {
      owner: ownerId,
      manager: createUser(
        owner,
        {
          displayName: 'Mara Manager',
          username: 'manager1',
          role: 'manager',
          secret: PASSWORDS.manager,
        },
        99,
      ),
      manager2: createUser(
        owner,
        {
          displayName: 'Mike Manager',
          username: 'manager2',
          role: 'manager',
          secret: PASSWORDS.manager2,
        },
        99,
      ),
      cashier: createUser(
        owner,
        {
          displayName: 'Cris Cashier',
          username: 'cashier1',
          role: 'cashier',
          secret: PINS.cashier,
        },
        99,
      ),
      cashier2: createUser(
        owner,
        {
          displayName: 'Cora Cashier',
          username: 'cashier2',
          role: 'cashier',
          secret: PINS.cashier2,
        },
        99,
      ),
    };
    w('auth.signOut', {}, owner, 99);
    return ids;
  }

  const audit = () =>
    db
      .prepare(
        'SELECT seq, event, result, actor_user_id, target, detail_json FROM audit_entry ORDER BY seq',
      )
      .all() as Array<{
      seq: number;
      event: string;
      result: string;
      actor_user_id: string | null;
      target: string | null;
      detail_json: string;
    }>;
  const lastAudit = () => audit().at(-1);

  /** Digest of everything a protected operation could change (users, store, register, training). */
  const snapshot = () =>
    createHash('sha256')
      .update(
        JSON.stringify([
          db
            .prepare(
              'SELECT user_id, username, display_name, role, secret_hash, active FROM app_user ORDER BY user_id',
            )
            .all(),
          db.prepare('SELECT * FROM store_meta').all(),
          db.prepare('SELECT * FROM register ORDER BY register_id').all(),
        ]),
      )
      .digest('hex');

  return {
    root,
    storeId,
    clock,
    db,
    runtime,
    events,
    internalErrors,
    send,
    w,
    r,
    signIn,
    createUser,
    staff,
    ownerId,
    audit,
    lastAudit,
    snapshot,
    close,
    crash,
  };
}

export type Fixture = ReturnType<typeof attach>;
