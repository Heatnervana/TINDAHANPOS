// T055 / US3: manager override (AC-301–AC-303; data-model.md override_approval). A signed-in user
// asks for one action their role does not allow; an owner or manager approves it on the same screen
// with their own secret and a reason. The approval is not a session: it covers exactly one payload
// (by hash), for one requester, once, within 60 s. The command that uses it records both people.
import { createHash } from 'node:crypto';
import { COMMANDS, newUuidV7 } from '@tindahanpos/contracts';
import {
  APPROVAL_TTL_SEC,
  approvalSubject,
  can,
  OVERRIDE_RULES,
  type Clock,
} from '@tindahanpos/domain';
import { defineCommand, type HandlerArgs } from '../bus.ts';
import { checkSecret } from '../auth/credentials.ts';
import { Rejection } from '../rejection.ts';

/** SHA-256 of what an approval covers (domain approvalSubject); the window computes the same. */
export function approvalHash(operation: string, payload: Record<string, unknown>): string {
  return createHash('sha256').update(approvalSubject(operation, payload)).digest('hex');
}

interface ApprovalRow {
  approval_id: string;
  requester_user_id: string;
  approver_user_id: string;
  operation: string;
  target: string;
  request_hash: string;
  reason: string;
  expires_utc: string;
  consumed_op_id: string | null;
}

export interface UsedApproval {
  approverUserId: string;
  reason: string;
}

/**
 * Checks and uses an approval for this request. Writes mark it consumed (by opId); a read (audit
 * query) may page the one approved filter until it expires and is recorded once. Throws
 * APPROVAL_INVALID (unknown, another requester, operation, target or payload), APPROVAL_EXPIRED or
 * APPROVAL_USED.
 */
export function useApproval(
  args: HandlerArgs<unknown>,
  clock: Clock,
  approvalId: string,
  operation: string,
  payload: Record<string, unknown>,
): UsedApproval {
  const rule = OVERRIDE_RULES[operation];
  const row = args.db
    .prepare('SELECT * FROM override_approval WHERE approval_id = ?')
    .get(approvalId) as ApprovalRow | undefined;
  const invalid = () =>
    new Rejection('APPROVAL_INVALID', 'This approval does not cover this action');
  if (
    !row ||
    !rule ||
    row.requester_user_id !== args.ctx.actor?.userId ||
    row.operation !== operation ||
    row.target !== rule.target ||
    row.request_hash !== approvalHash(operation, payload)
  ) {
    throw invalid();
  }
  if (Date.parse(row.expires_utc) < clock.nowMs()) {
    throw new Rejection('APPROVAL_EXPIRED', 'The approval has expired. Ask a manager again.');
  }
  const isRead = args.opId === undefined;
  if (!isRead && row.consumed_op_id !== null) {
    throw new Rejection('APPROVAL_USED', 'This approval was already used');
  }
  const firstUse = row.consumed_op_id === null;
  if (firstUse) {
    // A read has no opId: its approval is marked with the approval id itself (one filter).
    args.db
      .prepare('UPDATE override_approval SET consumed_op_id = ? WHERE approval_id = ?')
      .run(args.opId ?? `read:${row.approval_id}`, row.approval_id);
    args.audit({
      event: 'override.used',
      result: 'ok',
      actorUserId: row.requester_user_id,
      approverUserId: row.approver_user_id,
      target: row.target,
      reason: row.reason,
      detail: { operation, approvalId: row.approval_id },
    });
  } else if (!isRead || !row.consumed_op_id?.startsWith('read:')) {
    throw new Rejection('APPROVAL_USED', 'This approval was already used');
  }
  return { approverUserId: row.approver_user_id, reason: row.reason };
}

export function overrideCommands(clock: Clock) {
  return [
    defineCommand({
      type: 'override.request',
      kind: 'W',
      payload: COMMANDS['override.request'].payload,
      execute: (args) => {
        const { operation, target, requestHash, approver, reason } = args.payload;
        const requester = args.ctx.actor;
        if (!requester) throw new Rejection('NOT_SIGNED_IN', 'Sign in first', { retryable: true });
        const rule = OVERRIDE_RULES[operation];
        if (!rule || rule.target !== target) {
          throw new Rejection('VALIDATION', 'A manager cannot approve this action');
        }
        const denied = (why: string, approverUserId: string | null) =>
          args.audit({
            event: 'override.denied',
            result: 'denied',
            actorUserId: requester.userId,
            approverUserId,
            target,
            reason,
            detail: { operation, why },
          });

        if (approver.userId === requester.userId) {
          denied('SELF_APPROVAL', null);
          throw new Rejection('SELF_APPROVAL', 'Another person must approve', {
            keepEffects: true,
          });
        }
        let approverRow;
        try {
          approverRow = checkSecret(
            args,
            approver.userId,
            approver.secret,
            clock.nowMs(),
            'override',
          );
        } catch (e) {
          if (e instanceof Rejection) denied(e.code, null);
          throw e;
        }
        if (approverRow.role === 'cashier' || !can(approverRow.role, rule.permission)) {
          denied('APPROVER_NOT_PERMITTED', approverRow.user_id);
          throw new Rejection('APPROVER_NOT_PERMITTED', 'This person cannot approve this action', {
            keepEffects: true,
          });
        }

        const now = clock.nowMs();
        const approvalId = newUuidV7(now);
        const expiresUtc = new Date(now + APPROVAL_TTL_SEC * 1000).toISOString();
        args.db
          .prepare(
            `INSERT INTO override_approval (approval_id, requester_user_id, approver_user_id, operation,
               target, request_hash, reason, issued_utc, expires_utc)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            approvalId,
            requester.userId,
            approverRow.user_id,
            operation,
            target,
            requestHash,
            reason,
            new Date(now).toISOString(),
            expiresUtc,
          );
        args.audit({
          event: 'override.approved',
          result: 'ok',
          actorUserId: requester.userId,
          approverUserId: approverRow.user_id,
          target,
          reason,
          detail: { operation, approvalId },
        });
        return { approvalId, expiresUtc };
      },
    }),
    defineCommand({
      type: 'override.cancel',
      kind: 'W',
      payload: COMMANDS['override.cancel'].payload,
      execute: (args) => {
        args.audit({
          event: 'override.cancelled',
          result: 'denied',
          actorUserId: args.ctx.actor?.userId ?? null,
          target: args.payload.target,
          detail: { operation: args.payload.operation },
        });
        return {};
      },
    }),
  ];
}
