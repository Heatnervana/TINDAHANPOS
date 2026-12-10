// Sessions (task T040; research R-6). Tokens are 256 random bits held only in this process, bound to
// the window (webContents) they were issued to, and never written anywhere. The `session` table keeps
// who was signed in, from when to when, and why it ended. A service start ends every session left
// open (end_reason `restart`, AC-207). The idle lock runs here, so a frozen window still locks.
import { randomBytes } from 'node:crypto';
import { newUuidV7, type CommandError, type ServiceEvent } from '@tindahanpos/contracts';
import type { Clock, Role } from '@tindahanpos/domain';
import { withImmediate, type AuditWriter, type Db } from '@tindahanpos/store-sqlite';
import type { Actor, CallContext, HandlerArgs } from '../bus.ts';
import { Rejection } from '../rejection.ts';

export type EndReason = 'signout' | 'switch' | 'deactivated' | 'secret_reset' | 'restart';

interface Live {
  token: string;
  sessionId: string;
  userId: string;
  webContentsId: number;
  locked: boolean;
  lastActivityMono: number;
}

export interface SessionInfo {
  token: string;
  userId: string;
  role: Role;
  expiresIdleMinutes: number;
}

type Resolved = Pick<CallContext, 'actor' | 'session' | 'authError'>;

/** Ended tokens are remembered for this run so the window learns why (bounded). */
const MAX_ENDED = 1_000;

const sessionError = (
  code: 'NOT_SIGNED_IN' | 'SESSION_LOCKED' | 'SESSION_ENDED',
  message: string,
  details?: Record<string, unknown>,
): CommandError => ({ code, message, retryable: true, ...(details ? { details } : {}) });

export class Sessions {
  private readonly live = new Map<string, Live>();
  private readonly ended = new Map<string, EndReason>();
  /** Sessions a previous run left open, ended when this one started (AC-207). */
  readonly endedAtStart: number;

  private readonly db: Db;
  private readonly clock: Clock;
  private readonly audit: AuditWriter;
  private readonly onEvent: (webContentsId: number, event: ServiceEvent) => void;
  private readonly onError: (what: string, error: unknown) => void;

  constructor(
    db: Db,
    clock: Clock,
    audit: AuditWriter,
    onEvent: (webContentsId: number, event: ServiceEvent) => void,
    onError: (what: string, error: unknown) => void = () => {},
  ) {
    this.db = db;
    this.clock = clock;
    this.audit = audit;
    this.onEvent = onEvent;
    this.onError = onError;
    this.endedAtStart = withImmediate(db, () => {
      const open = db.prepare('SELECT session_id FROM session WHERE ended_utc IS NULL').all();
      if (open.length === 0) return 0;
      db.prepare(
        "UPDATE session SET ended_utc = ?, end_reason = 'restart' WHERE ended_utc IS NULL",
      ).run(this.nowIso());
      audit.append({
        event: 'service.restarted',
        result: 'ok',
        detail: { endedSessions: open.length },
      });
      return open.length;
    });
  }

  private nowIso(): string {
    return new Date(this.clock.nowMs()).toISOString();
  }

  idleMinutes(): number {
    const row = this.db.prepare('SELECT idle_lock_minutes FROM store_meta').get() as
      { idle_lock_minutes: number } | undefined;
    return row?.idle_lock_minutes ?? 5;
  }

  private role(userId: string): Role | null {
    const row = this.db
      .prepare('SELECT role FROM app_user WHERE user_id = ? AND active = 1')
      .get(userId) as { role: Role } | undefined;
    return row?.role ?? null;
  }

  info(session: { token: string; userId: string }, role: Role): SessionInfo {
    return {
      token: session.token,
      userId: session.userId,
      role,
      expiresIdleMinutes: this.idleMinutes(),
    };
  }

  /** Who is behind a request. Locks a session whose idle time ran out before answering. */
  resolve(token: string | undefined, webContentsId: number): Resolved {
    if (!token) return { authError: sessionError('NOT_SIGNED_IN', 'Sign in first') };
    const reason = this.ended.get(token);
    if (reason) {
      return { authError: sessionError('SESSION_ENDED', 'This session has ended', { reason }) };
    }
    const s = this.live.get(token);
    if (!s) {
      // Every token this run issued is live or ended, so an unknown one is from before a restart.
      return {
        authError: sessionError('SESSION_ENDED', 'The system restarted. Please sign in again.', {
          reason: 'restart',
        }),
      };
    }
    // A token from another window is treated as no token: windows never share a session.
    if (s.webContentsId !== webContentsId) {
      return { authError: sessionError('NOT_SIGNED_IN', 'Sign in first') };
    }
    const role = this.role(s.userId);
    if (!role) return { authError: sessionError('SESSION_ENDED', 'This session has ended') };
    this.lockIfIdle(s);
    const session = { token, userId: s.userId, role, locked: s.locked };
    if (s.locked) {
      return { session, authError: sessionError('SESSION_LOCKED', 'The screen is locked') };
    }
    return { session, actor: { userId: s.userId, role } };
  }

  /** User activity (session.touch and write commands) restarts the idle period. */
  touch(token: string): void {
    const s = this.live.get(token);
    if (s && !s.locked) s.lastActivityMono = this.clock.monotonicMs();
  }

  /** Called by the host timer: locks every session whose idle period has run out. */
  tick(): void {
    for (const s of this.live.values()) this.lockIfIdle(s);
  }

  /**
   * The lock itself is in memory and always happens. Its audit entry is best effort: when it cannot
   * be written (disk full) the failure is reported, and requests keep getting answers.
   */
  private lockIfIdle(s: Live): void {
    if (s.locked) return;
    try {
      if (this.clock.monotonicMs() - s.lastActivityMono < this.idleMinutes() * 60_000) return;
    } catch (e) {
      this.onError('session.idleCheck', e);
      return;
    }
    s.locked = true;
    try {
      withImmediate(this.db, () =>
        this.audit.append({
          event: 'session.locked',
          result: 'ok',
          actorUserId: s.userId,
          detail: { cause: 'idle' },
        }),
      );
    } catch (e) {
      this.onError('session.locked', e);
    }
    try {
      this.onEvent(s.webContentsId, { type: 'session.locked', data: { cause: 'idle' } });
    } catch (e) {
      this.onError('session.locked', e);
    }
  }

  // ---- inside a command's transaction: rows now, memory once it commits ----

  /** Starts a session for this window, ending the one it had (switch user). */
  start(args: HandlerArgs<unknown>, userId: string): { token: string; userId: string } {
    this.endWindow(args, 'switch');
    const register = this.db.prepare('SELECT register_id FROM register WHERE active = 1').get() as
      { register_id: string } | undefined;
    if (!register) throw new Error('no active register');
    const sessionId = newUuidV7(this.clock.nowMs());
    this.db
      .prepare(
        'INSERT INTO session (session_id, user_id, register_id, started_utc) VALUES (?, ?, ?, ?)',
      )
      .run(sessionId, userId, register.register_id, this.nowIso());
    const token = randomBytes(32).toString('base64url');
    const webContentsId = args.ctx.webContentsId;
    args.onCommit(() =>
      this.live.set(token, {
        token,
        sessionId,
        userId,
        webContentsId,
        locked: false,
        lastActivityMono: this.clock.monotonicMs(),
      }),
    );
    return { token, userId };
  }

  /** Ends the sessions of this window (sign-out, or switch before a new sign-in). */
  endWindow(args: HandlerArgs<unknown>, reason: 'signout' | 'switch'): void {
    const mine = [...this.live.values()].filter((s) => s.webContentsId === args.ctx.webContentsId);
    this.endSessions(args, mine, reason, reason === 'switch');
  }

  /** Ends every session of a user (deactivated, or their secret was reset; AC-205). */
  endUser(
    args: HandlerArgs<unknown>,
    userId: string,
    reason: 'deactivated' | 'secret_reset',
  ): void {
    const theirs = [...this.live.values()].filter((s) => s.userId === userId);
    this.endSessions(args, theirs, reason, true);
    // Rows a previous window left open (not live in memory) end too.
    this.db
      .prepare(
        'UPDATE session SET ended_utc = ?, end_reason = ? WHERE user_id = ? AND ended_utc IS NULL',
      )
      .run(this.nowIso(), reason, userId);
  }

  private endSessions(
    args: HandlerArgs<unknown>,
    sessions: Live[],
    reason: EndReason,
    auditEach: boolean,
  ): void {
    const end = this.db.prepare(
      'UPDATE session SET ended_utc = ?, end_reason = ? WHERE session_id = ? AND ended_utc IS NULL',
    );
    for (const s of sessions) {
      end.run(this.nowIso(), reason, s.sessionId);
      if (auditEach) {
        args.audit({
          event: 'session.ended',
          result: 'ok',
          actorUserId: s.userId,
          detail: { reason },
        });
      }
    }
    args.onCommit(() => {
      for (const s of sessions) {
        this.live.delete(s.token);
        this.remember(s.token, reason);
        if (s.webContentsId !== args.ctx.webContentsId) {
          this.onEvent(s.webContentsId, { type: 'session.ended', data: { reason } });
        }
      }
    });
  }

  private remember(token: string, reason: EndReason): void {
    if (this.ended.size >= MAX_ENDED) {
      const oldest = this.ended.keys().next().value;
      if (oldest !== undefined) this.ended.delete(oldest);
    }
    this.ended.set(token, reason);
  }

  /**
   * The window closed (or reloaded and lost its token): its sessions end now, as a sign-out, so the
   * idle timer does not lock them later and their rows do not stay open.
   */
  windowClosed(webContentsId: number): void {
    const mine = [...this.live.values()].filter((s) => s.webContentsId === webContentsId);
    if (mine.length === 0) return;
    for (const s of mine) {
      this.live.delete(s.token);
      this.remember(s.token, 'signout');
    }
    try {
      withImmediate(this.db, () => {
        const end = this.db.prepare(
          "UPDATE session SET ended_utc = ?, end_reason = 'signout' WHERE session_id = ? AND ended_utc IS NULL",
        );
        for (const s of mine) {
          end.run(this.nowIso(), s.sessionId);
          this.audit.append({
            event: 'session.ended',
            result: 'ok',
            actorUserId: s.userId,
            detail: { reason: 'signout', cause: 'windowClosed' },
          });
        }
      });
    } catch (e) {
      // The rows stay open and end as `restart` at the next start.
      this.onError('session.windowClosed', e);
    }
  }

  setLocked(args: HandlerArgs<unknown>, token: string, locked: boolean): void {
    args.onCommit(() => {
      const s = this.live.get(token);
      if (!s) return;
      s.locked = locked;
      if (!locked) s.lastActivityMono = this.clock.monotonicMs();
    });
  }

  /** Graceful stop: the sessions end now, so the next start has nothing to report. */
  closeAll(): void {
    if (this.live.size === 0) return;
    withImmediate(this.db, () =>
      this.db
        .prepare("UPDATE session SET ended_utc = ?, end_reason = 'restart' WHERE ended_utc IS NULL")
        .run(this.nowIso()),
    );
    for (const s of this.live.values()) this.remember(s.token, 'restart');
    this.live.clear();
  }
}

/** The signed-in actor; the bus has already refused requests without one. */
export function actorOf(args: HandlerArgs<unknown>): Actor {
  if (!args.ctx.actor) throw new Rejection('NOT_SIGNED_IN', 'Sign in first', { retryable: true });
  return args.ctx.actor;
}
