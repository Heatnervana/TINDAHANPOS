// S2/T040: the day summary (spec US6 FR-050, AC-601–AC-605; research R-207). Every figure is a sum of
// stored per-sale values for sales completed on the Manila business date; shifts are listed on the
// date they opened and cover the whole shift.
import { COMMANDS } from '@tindahanpos/contracts';
import { manilaBusinessDate, type Clock } from '@tindahanpos/domain';
import { authorize } from '../auth/credentials.ts';
import { defineCommand } from '../bus.ts';
import { readSalesSettings } from './sales-settings.ts';
import { shiftNetCash } from './shift.ts';

export function daySummaryCommands(clock: Clock) {
  return [
    defineCommand({
      type: 'day.summary',
      kind: 'R',
      payload: COMMANDS['day.summary'].payload,
      execute: (args) => {
        authorize(args, 'day.summary');
        const db = args.db;
        const date = args.payload.businessDate;
        const totals = db
          .prepare(
            `SELECT count(*) AS count, ifnull(sum(gross), 0) AS gross,
               ifnull(sum(vat_removed), 0) AS vatRemoved, ifnull(sum(discount), 0) AS discount,
               ifnull(sum(net), 0) AS net, ifnull(sum(cash_received), 0) AS cashReceived,
               ifnull(sum(change_given), 0) AS change, ifnull(sum(vat_included), 0) AS vatIncluded,
               ifnull(sum(vat_exempt_sales), 0) AS vatExemptSales
             FROM sale WHERE business_date = ?`,
          )
          .get(date) as {
          count: number;
          gross: number;
          vatRemoved: number;
          discount: number;
          net: number;
          cashReceived: number;
          change: number;
          vatIncluded: number;
          vatExemptSales: number;
        };
        const ewallet = (kind: 'gcash' | 'maya') =>
          (
            db
              .prepare(
                `SELECT ifnull(sum(p.amount), 0) AS n FROM sale_payment p JOIN sale s USING (sale_id)
                 WHERE s.business_date = ? AND p.kind = ?`,
              )
              .get(date, kind) as { n: number }
          ).n;
        const shifts = db
          .prepare(
            `SELECT sh.shift_id, u.display_name, sh.opened_utc, sh.closed_utc, sh.opening_float,
               sh.expected, sh.counted, sh.variance,
               (SELECT count(DISTINCT business_date) FROM sale WHERE shift_id = sh.shift_id) AS days,
               (SELECT min(business_date) FROM sale WHERE shift_id = sh.shift_id) AS first_sale_date
             FROM shift sh JOIN app_user u ON u.user_id = sh.opened_by
             WHERE sh.business_date = ? ORDER BY sh.opened_utc`,
          )
          .all(date) as Array<{
          shift_id: string;
          display_name: string;
          opened_utc: string;
          closed_utc: string | null;
          opening_float: number;
          expected: number | null;
          counted: number | null;
          variance: number | null;
          days: number;
          first_sale_date: string | null;
        }>;
        const kind = (db.prepare('SELECT kind FROM store_meta').get() as { kind: string }).kind;
        return {
          businessDate: date,
          training: kind === 'training',
          // VAT rows show for a VAT store, and for any day whose stored sales carry VAT figures
          // (the status may have changed since), so the shown figures always add up (AC-601).
          vatStore:
            readSalesSettings(db).taxStatus === 'vat' ||
            totals.vatRemoved > 0 ||
            totals.vatIncluded > 0 ||
            totals.vatExemptSales > 0,
          ...totals,
          netCash: totals.cashReceived - totals.change,
          gcash: ewallet('gcash'),
          maya: ewallet('maya'),
          shifts: shifts.map((sh) => ({
            shiftId: sh.shift_id,
            userName: sh.display_name,
            openedUtc: sh.opened_utc,
            closedUtc: sh.closed_utc,
            float: sh.opening_float,
            netCash: shiftNetCash(db, sh.shift_id),
            expected: sh.expected,
            counted: sh.counted,
            variance: sh.variance,
            // Owner decision 2026-12-11: marked when it has sales on two dates, or when it was
            // still open (or closed) after midnight of its opening day (FR-050).
            continuesPastMidnight:
              sh.days > 1 ||
              (sh.days === 1 && sh.first_sale_date !== date) ||
              manilaBusinessDate(sh.closed_utc ? Date.parse(sh.closed_utc) : clock.nowMs()) > date,
          })),
        };
      },
    }),
  ];
}
