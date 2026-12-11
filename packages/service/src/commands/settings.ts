// T042b: settings.update (business, register, idle lock) with before/after values in the audit
// (FR-032). Owner: everything. Manager: the idle lock only. Cashier: the idle lock with a manager's
// approval (US3, override.ts): the change is recorded as the cashier's, with the approver and reason.
import { COMMANDS } from '@tindahanpos/contracts';
import type { Clock, Permission } from '@tindahanpos/domain';
import { defineCommand } from '../bus.ts';
import { authorize } from '../auth/credentials.ts';
import { useApproval, type UsedApproval } from './override.ts';

interface MetaRow {
  business_name: string;
  trade_name: string | null;
  address: string;
  tin: string | null;
  branch_code: string | null;
  rdo_code: string | null;
  idle_lock_minutes: number;
}

export function settingsCommands(clock: Clock) {
  return [
    defineCommand({
      type: 'settings.get',
      kind: 'R',
      payload: COMMANDS['settings.get'].payload,
      execute: ({ db }) => {
        const meta = db
          .prepare(
            'SELECT business_name, trade_name, address, tin, branch_code, rdo_code, idle_lock_minutes FROM store_meta',
          )
          .get() as MetaRow;
        const register = db.prepare('SELECT name, number FROM register WHERE active = 1').get() as {
          name: string;
          number: number;
        };
        return {
          business: {
            name: meta.business_name,
            tradeName: meta.trade_name,
            address: meta.address,
            tin: meta.tin,
            branchCode: meta.branch_code,
            rdoCode: meta.rdo_code,
          },
          register: { name: register.name, number: register.number },
          idleLockMinutes: meta.idle_lock_minutes,
        };
      },
    }),
    defineCommand({
      type: 'settings.update',
      kind: 'W',
      payload: COMMANDS['settings.update'].payload,
      execute: (args) => {
        const { business, register, idleLockMinutes, approvalId } = args.payload;
        // Every part must be allowed before anything changes (refused as a whole). An approval
        // stands in for the idle-lock permission only; it is used last, so a refusal keeps it.
        const needed = new Set<Permission>();
        if (business || register) needed.add('settings.business');
        if (idleLockMinutes !== undefined && approvalId === undefined)
          needed.add('settings.idleLock');
        let actorUserId = args.ctx.actor?.userId ?? '';
        for (const permission of needed) actorUserId = authorize(args, permission).userId;
        let approved: UsedApproval | null = null;
        if (approvalId !== undefined) {
          approved = useApproval(args, clock, approvalId, 'settings.update', args.payload);
        }

        const meta = args.db
          .prepare(
            'SELECT business_name, trade_name, address, tin, branch_code, rdo_code, idle_lock_minutes FROM store_meta',
          )
          .get() as MetaRow;

        if (business) {
          const before = {
            name: meta.business_name,
            tradeName: meta.trade_name,
            address: meta.address,
            tin: meta.tin,
            branchCode: meta.branch_code,
            rdoCode: meta.rdo_code,
          };
          const after = {
            name: business.name,
            tradeName: business.tradeName || null,
            address: business.address,
            tin: business.tin || null,
            branchCode: business.branchCode ?? null,
            rdoCode: business.rdoCode || null,
          };
          args.db
            .prepare(
              `UPDATE store_meta SET business_name = ?, trade_name = ?, address = ?, tin = ?,
                 branch_code = ?, rdo_code = ?`,
            )
            .run(
              after.name,
              after.tradeName,
              after.address,
              after.tin,
              after.branchCode,
              after.rdoCode,
            );
          args.audit({
            event: 'settings.changed',
            result: 'ok',
            actorUserId,
            target: 'business',
            detail: { before, after },
          });
        }

        if (register) {
          const current = args.db
            .prepare('SELECT register_id, name, number FROM register WHERE active = 1')
            .get() as { register_id: string; name: string; number: number };
          args.db
            .prepare('UPDATE register SET name = ?, number = ? WHERE register_id = ?')
            .run(register.name, register.number, current.register_id);
          args.audit({
            event: 'register.updated',
            result: 'ok',
            actorUserId,
            target: `register:${current.register_id}`,
            detail: {
              before: { name: current.name, number: current.number },
              after: { name: register.name, number: register.number },
            },
          });
        }

        if (idleLockMinutes !== undefined) {
          args.db.prepare('UPDATE store_meta SET idle_lock_minutes = ?').run(idleLockMinutes);
          args.audit({
            event: 'settings.changed',
            result: 'ok',
            actorUserId,
            ...(approved
              ? { approverUserId: approved.approverUserId, reason: approved.reason }
              : {}),
            target: 'idleLock',
            detail: {
              before: { idleLockMinutes: meta.idle_lock_minutes },
              after: { idleLockMinutes },
            },
          });
        }
        return {};
      },
    }),
  ];
}
