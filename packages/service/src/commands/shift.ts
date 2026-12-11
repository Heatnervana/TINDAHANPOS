// S2/T017: shifts (spec US2 FR-010–FR-012; data-model.md shift). One open shift per register; the
// close records counted, expected (float + net cash of the shift's sales) and variance in one
// transaction, so every sale is either in expected cash or refused because the shift is closed.
import { COMMANDS, newUuidV7 } from '@tindahanpos/contracts';
import { can, manilaBusinessDate, type Clock } from '@tindahanpos/domain';
import type { Db } from '@tindahanpos/store-sqlite';
import { authorize } from '../auth/credentials.ts';
import { defineCommand } from '../bus.ts';
import { Rejection } from '../rejection.ts';

export interface ShiftRow {
  shift_id: string;
  register_id: string;
  opened_by: string;
  opened_by_name: string;
  opened_utc: string;
  business_date: string;
  opening_float: number;
  closed_utc: string | null;
}

const SHIFT_SELECT = `SELECT s.shift_id, s.register_id, s.opened_by, u.display_name AS opened_by_name,
  s.opened_utc, s.business_date, s.opening_float, s.closed_utc
  FROM shift s JOIN app_user u ON u.user_id = s.opened_by`;

export function activeRegisterId(db: Db): string {
  return (
    db.prepare('SELECT register_id FROM register WHERE active = 1').get() as {
      register_id: string;
    }
  ).register_id;
}

/** The register's open shift, if any. */
export function openShift(db: Db): ShiftRow | undefined {
  return db
    .prepare(`${SHIFT_SELECT} WHERE s.register_id = ? AND s.closed_utc IS NULL`)
    .get(activeRegisterId(db)) as ShiftRow | undefined;
}

/** Cash kept by the store in a shift: cash received − change over its sales (FR-011). */
export function shiftNetCash(db: Db, shiftId: string): number {
  return (
    db
      .prepare(
        'SELECT ifnull(sum(cash_received - change_given), 0) AS n FROM sale WHERE shift_id = ?',
      )
      .get(shiftId) as { n: number }
  ).n;
}

export function shiftCommands(clock: Clock) {
  return [
    defineCommand({
      type: 'shift.current',
      kind: 'R',
      payload: COMMANDS['shift.current'].payload,
      execute: (args) => {
        const s = openShift(args.db);
        return {
          shift: s
            ? {
                shiftId: s.shift_id,
                openedBy: s.opened_by,
                openedByName: s.opened_by_name,
                openedUtc: s.opened_utc,
                businessDate: s.business_date,
                float: s.opening_float,
                mine: s.opened_by === args.ctx.actor?.userId,
              }
            : null,
        };
      },
    }),
    defineCommand({
      type: 'shift.open',
      kind: 'W',
      payload: COMMANDS['shift.open'].payload,
      execute: (args) => {
        const actor = authorize(args, 'sale.sell');
        const existing = openShift(args.db);
        if (existing)
          throw new Rejection('SHIFT_ALREADY_OPEN', 'A shift is already open on this register', {
            details: { name: existing.opened_by_name, openedUtc: existing.opened_utc },
          });
        const now = clock.nowMs();
        const shiftId = newUuidV7(now);
        args.db
          .prepare(
            `INSERT INTO shift (shift_id, register_id, opened_by, opened_utc, business_date,
               opening_float) VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(
            shiftId,
            activeRegisterId(args.db),
            actor.userId,
            new Date(now).toISOString(),
            manilaBusinessDate(now),
            args.payload.float,
          );
        args.audit({
          event: 'shift.opened',
          result: 'ok',
          actorUserId: actor.userId,
          target: `shift:${shiftId}`,
          detail: { shiftId, float: args.payload.float },
        });
        return { shiftId };
      },
    }),
    defineCommand({
      type: 'shift.close',
      kind: 'W',
      payload: COMMANDS['shift.close'].payload,
      execute: (args) => {
        const { shiftId, counted } = args.payload;
        const s = args.db.prepare(`${SHIFT_SELECT} WHERE s.shift_id = ?`).get(shiftId) as
          ShiftRow | undefined;
        if (!s) throw new Rejection('NOT_FOUND', 'No such shift');
        const actor = authorize(args, 'sale.sell');
        if (s.opened_by !== actor.userId && !can(actor.role, 'shift.closeAny'))
          authorize(args, 'shift.closeAny', `shift:${shiftId}`);
        if (s.closed_utc !== null) throw new Rejection('SHIFT_CLOSED', 'This shift is closed');
        const netCash = shiftNetCash(args.db, shiftId);
        const expected = s.opening_float + netCash;
        const variance = counted - expected;
        args.db
          .prepare(
            `UPDATE shift SET closed_by = ?, closed_utc = ?, counted = ?, expected = ?, variance = ?
             WHERE shift_id = ?`,
          )
          .run(
            actor.userId,
            new Date(clock.nowMs()).toISOString(),
            counted,
            expected,
            variance,
            shiftId,
          );
        const figures = { float: s.opening_float, netCash, expected, counted, variance };
        args.audit({
          event: 'shift.closed',
          result: 'ok',
          actorUserId: actor.userId,
          target: `shift:${shiftId}`,
          detail: { shiftId, ...figures },
        });
        return figures;
      },
    }),
  ];
}
