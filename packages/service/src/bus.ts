// Command bus (task T020; architecture §4 and §6): validate → authorize → execute in one
// transaction → audit → operation_result, plus op.status. Every write commits its effects, its audit
// entries and its operation_result together, so a retry with the same opId never repeats an effect.
import { createHash } from 'node:crypto';
import {
  describeIssues,
  maskSecrets,
  parseEnvelope,
  type CommandError,
  type CommandKind,
  type ResponseEnvelope,
} from '@tindahanpos/contracts';
import { canonicalJson, type Role } from '@tindahanpos/domain';
import {
  withImmediate,
  type AuditInput,
  type AuditWriter,
  type Db,
} from '@tindahanpos/store-sqlite';
import { z } from 'zod';
import { Rejection } from './rejection.ts';

export interface Actor {
  userId: string;
  role: Role;
}

/**
 * Who sent the request. `webContentsId` comes from the main process (the renderer cannot choose it);
 * the rest is resolved by the store runtime from the request's session token (auth/sessions.ts).
 */
export interface CallContext {
  webContentsId: number;
  /** The signed-in user, when the token names an unlocked session of this window. */
  actor?: Actor;
  /** The session the token names, locked or not (lock, unlock and sign-out work on it). */
  session?: { token: string; userId: string; role: Role; locked: boolean };
  /** The answer for a command that needs a session when there is none (or it is locked or ended). */
  authError?: CommandError;
}

/**
 * Who may send a command. `signedIn` (the default) needs an unlocked session; `session` accepts a
 * locked one too; `public` needs none. Permissions on top of that are checked by the handler.
 */
export type Access = 'public' | 'session' | 'signedIn';

export interface HandlerArgs<P> {
  db: Db;
  payload: P;
  opId: string | undefined;
  /** The command type, for audit details such as a permission denial. */
  type: string;
  ctx: CallContext;
  /** Appends an audit entry in the command's transaction, tagged with its opId. */
  audit: (entry: AuditInput) => void;
  /** Runs after the transaction commits (sessions in memory, events). Dropped when it rolls back. */
  onCommit: (fn: () => void) => void;
  /** What the handler's `prepare` step produced (writes only); see CommandHandler.prepare. */
  prepared?: Prepared;
}

/** The outcome of a `prepare` step: its value, or what it threw. */
export type Prepared = { value: unknown } | { error: unknown };

export interface PrepareArgs<P> {
  db: Db;
  payload: P;
  type: string;
  ctx: CallContext;
}

export interface CommandHandler<P = unknown, R = unknown> {
  type: string;
  kind: CommandKind;
  /** Default `signedIn`. */
  access?: Access;
  payload: z.ZodType<P>;
  /** Throws `Rejection` for expected refusals. Authorization lands here with sessions (T035+). */
  execute: (args: HandlerArgs<P>) => R;
  /** What a replay returns instead of the live result. Required when the result holds a secret. */
  redact?: (result: R) => unknown;
  /**
   * Writes only: work that cannot run inside a transaction (a backup's VACUUM INTO). It runs after the
   * replay and disk checks, before BEGIN, and must not write to the store; `execute` then gets its
   * outcome as `prepared` and records the command (audit, rows, operation result) in the transaction
   * as usual. It runs only for a valid payload and must check permissions itself without writing (a
   * refusal is then audited by `execute`).
   */
  prepare?: (args: PrepareArgs<P>) => unknown;
}

export function defineCommand<P, R>(handler: CommandHandler<P, R>): CommandHandler<P, R> {
  return handler;
}

/** Refuses writes before BEGIN (FR-043); see jobs/disk.ts. */
export interface DiskGuard {
  assertWritable(): void;
}

export interface BusOptions {
  db: Db;
  audit: AuditWriter;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- handlers of different payload types
  handlers: ReadonlyArray<CommandHandler<any, any>>;
  disk?: DiskGuard;
  nowUtc?: () => string;
  /** Called for unexpected failures (the host logs them). Never receives payload values. */
  onInternalError?: (type: string, opId: string | undefined, error: unknown) => void;
}

export interface Bus {
  dispatch(raw: unknown, ctx: CallContext): ResponseEnvelope;
  kinds(): ReadonlyMap<string, CommandKind>;
}

interface StoredRow {
  type: string;
  actor_user_id: string | null;
  request_hash: string;
  status: 'ok' | 'rejected';
  result_json: string;
}

/**
 * Identifies a request for idempotency. Secret fields are masked first: an unsalted fast hash of a
 * payload holding a password or PIN would let anyone with the DB file brute-force the secret.
 */
export function requestHash(type: string, payload: unknown): string {
  return createHash('sha256')
    .update(canonicalJson({ type, v: 1, payload: maskSecrets(type, payload) as never }))
    .digest('hex');
}

function rowToResponse(opId: string, row: StoredRow): ResponseEnvelope {
  const value = JSON.parse(row.result_json) as unknown;
  return row.status === 'ok'
    ? { opId, status: 'ok', result: value }
    : { opId, status: 'rejected', error: value as CommandError };
}

const opStatus = defineCommand({
  type: 'op.status',
  kind: 'R',
  access: 'session',
  payload: z.strictObject({ opId: z.string() }),
  execute: () => undefined as unknown, // handled inside the bus
});

export function createBus(options: BusOptions): Bus {
  const { db, audit } = options;
  const nowUtc = options.nowUtc ?? (() => new Date().toISOString());
  const handlers = new Map<string, CommandHandler>();
  for (const h of [opStatus, ...options.handlers]) {
    if (handlers.has(h.type)) throw new Error(`duplicate handler ${h.type}`);
    handlers.set(h.type, h as CommandHandler);
  }
  const kinds = new Map([...handlers].map(([t, h]) => [t, h.kind] as const));

  const findOp = db.prepare(
    'SELECT type, actor_user_id, request_hash, status, result_json FROM operation_result WHERE op_id = ?',
  );
  const insertOp = db.prepare(
    'INSERT INTO operation_result (op_id, type, actor_user_id, request_hash, status, result_json, committed_at_utc) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );

  const rejected = (opId: string | undefined, error: CommandError): ResponseEnvelope => ({
    ...(opId ? { opId } : {}),
    status: 'rejected',
    error,
  });

  function internal(type: string, opId: string | undefined, e: unknown): ResponseEnvelope {
    options.onInternalError?.(type, opId, e);
    return {
      ...(opId ? { opId } : {}),
      status: 'error',
      error: { code: 'INTERNAL', message: 'Unexpected service error', retryable: true },
    };
  }

  function runAfterCommit(type: string, opId: string | undefined, fns: Array<() => void>): void {
    for (const fn of fns) {
      try {
        fn();
      } catch (e) {
        options.onInternalError?.(type, opId, e); // committed already: report, never undo
      }
    }
  }

  function runRead(handler: CommandHandler, payload: unknown, ctx: CallContext): ResponseEnvelope {
    if (handler === opStatus) {
      // Only the user who sent the command learns its outcome (a locked session may ask).
      const opId = (payload as { opId: string }).opId;
      const row = findOp.get(opId) as StoredRow | undefined;
      const mine = row && row.actor_user_id !== null && row.actor_user_id === ctx.session?.userId;
      return {
        status: 'ok',
        result: mine ? { known: true, response: rowToResponse(opId, row) } : { known: false },
      };
    }
    const after: Array<() => void> = [];
    const result = handler.execute({
      db,
      payload,
      opId: undefined,
      type: handler.type,
      ctx,
      audit: (entry) => audit.append(entry),
      onCommit: (fn) => after.push(fn),
    });
    runAfterCommit(handler.type, undefined, after);
    return { status: 'ok', result };
  }

  function runWrite(
    handler: CommandHandler,
    opId: string,
    rawPayload: unknown,
    ctx: CallContext,
  ): ResponseEnvelope {
    let hash: string;
    try {
      hash = requestHash(handler.type, rawPayload);
    } catch {
      // undefined, NaN, Date, ... survive structured clone but have no canonical form. Not stored:
      // without a hash there is nothing a replay could be compared with.
      return rejected(opId, {
        code: 'VALIDATION',
        message: 'Payload contains values that are not plain JSON',
        retryable: false,
      });
    }
    const replay = (row: StoredRow): ResponseEnvelope =>
      row.request_hash === hash && row.type === handler.type
        ? rowToResponse(opId, row)
        : rejected(opId, {
            code: 'OP_ID_CONFLICT',
            message: 'This opId was already used for a different request',
            retryable: false,
          });

    const existing = findOp.get(opId) as StoredRow | undefined;
    if (existing) return replay(existing);

    // Disk check happens before BEGIN and is not stored: the same opId may succeed once space is freed.
    options.disk?.assertWritable();

    let prepared: Prepared | undefined;
    if (handler.prepare) {
      const valid = handler.payload.safeParse(rawPayload);
      if (valid.success) {
        try {
          prepared = {
            value: handler.prepare({ db, payload: valid.data, type: handler.type, ctx }),
          };
        } catch (e) {
          prepared = { error: e };
        }
      }
    }

    const store = (status: 'ok' | 'rejected', value: unknown) =>
      insertOp.run(
        opId,
        handler.type,
        ctx.actor?.userId ?? null,
        hash,
        status,
        JSON.stringify(value ?? {}),
        nowUtc(),
      );

    const after: Array<() => void> = [];
    const response = withImmediate(db, () => {
      const raced = findOp.get(opId) as StoredRow | undefined;
      if (raced) return replay(raced);

      const parsed = handler.payload.safeParse(rawPayload);
      if (!parsed.success) {
        const error: CommandError = {
          code: 'VALIDATION',
          message: describeIssues(parsed.error),
          retryable: false,
        };
        store('rejected', error);
        return rejected(opId, error);
      }
      try {
        // Inner transaction = savepoint: a Rejection rolls back the effects but keeps the outer one,
        // unless it asks to keep them (a failed sign-in still counts and is audited).
        const outcome = db.transaction(() => {
          try {
            return {
              result: handler.execute({
                db,
                payload: parsed.data,
                opId,
                type: handler.type,
                ctx,
                audit: (entry) => audit.append({ ...entry, opId }),
                onCommit: (fn) => after.push(fn),
                ...(prepared ? { prepared } : {}),
              }) as unknown,
            };
          } catch (e) {
            if (e instanceof Rejection && e.keepEffects) return { kept: e };
            throw e;
          }
        })();
        if ('kept' in outcome) {
          const error = outcome.kept.toError();
          if (!outcome.kept.retryable) store('rejected', error);
          return rejected(opId, error);
        }
        const { result } = outcome;
        // The live answer is the JSON form of the result, so it equals what a replay returns
        // (undefined → {}, Date → string, undefined fields dropped). Redacted results differ by design.
        const live = JSON.parse(JSON.stringify(result ?? {})) as unknown;
        store('ok', handler.redact ? handler.redact(result) : live);
        return { opId, status: 'ok', result: live } satisfies ResponseEnvelope;
      } catch (e) {
        if (!(e instanceof Rejection)) throw e;
        after.length = 0; // rolled back: nothing to follow up
        const error = e.toError();
        if (!e.retryable) store('rejected', error);
        return rejected(opId, error);
      }
    });
    runAfterCommit(handler.type, opId, after);
    return response;
  }

  /**
   * The stored answer for a request identical to one already committed (same opId, type and
   * payload), or null. It is returned before the session check: a write that committed just before
   * the service restarted, or the screen locked, still gets its result (constitution: a retry with
   * the same opId returns the stored result). Anything else meets the session check first.
   */
  function storedReplay(
    handler: CommandHandler,
    opId: string,
    payload: unknown,
  ): ResponseEnvelope | null {
    const row = findOp.get(opId) as StoredRow | undefined;
    if (row?.type !== handler.type) return null;
    try {
      return row.request_hash === requestHash(handler.type, payload)
        ? rowToResponse(opId, row)
        : null;
    } catch {
      return null;
    }
  }

  return {
    kinds: () => kinds,
    dispatch(raw, ctx) {
      const env = parseEnvelope(raw, (t) => kinds.get(t));
      if (!env.ok) return rejected(env.opId, env.error);
      const { request, kind } = env;
      const handler = handlers.get(request.type);
      if (!handler)
        return rejected(request.opId, {
          code: 'UNKNOWN_COMMAND',
          message: request.type,
          retryable: false,
        });
      if (kind === 'W' && request.opId) {
        const stored = storedReplay(handler, request.opId, request.payload);
        if (stored) return stored;
      }
      const access = handler.access ?? 'signedIn';
      if ((access === 'signedIn' && !ctx.actor) || (access === 'session' && !ctx.session)) {
        return rejected(
          request.opId,
          ctx.authError ?? {
            code: 'NOT_SIGNED_IN',
            message: 'Sign in first',
            retryable: true,
          },
        );
      }
      try {
        if (kind === 'W') return runWrite(handler, request.opId ?? '', request.payload, ctx);
        const parsed = handler.payload.safeParse(request.payload);
        if (!parsed.success)
          return rejected(undefined, {
            code: 'VALIDATION',
            message: describeIssues(parsed.error),
            retryable: false,
          });
        return runRead(handler, parsed.data, ctx);
      } catch (e) {
        if (e instanceof Rejection) return rejected(request.opId, e.toError());
        return internal(request.type, request.opId, e);
      }
    },
  };
}
