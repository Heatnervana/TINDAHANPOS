// S2/T011: sales and printer settings (spec FR-040, AC-505; data-model.md sales_settings). Tax and
// discount values are unvalidated defaults (owner only); the printer and width are for owners and
// managers. Changes are audited as settings.changed with before and after (S1 FR-032).
import { COMMANDS } from '@tindahanpos/contracts';
import type { Clock, Permission, PricingSettings } from '@tindahanpos/domain';
import type { Db } from '@tindahanpos/store-sqlite';
import { authorize } from '../auth/credentials.ts';
import { defineCommand } from '../bus.ts';
import { Rejection } from '../rejection.ts';

export interface SalesSettings extends PricingSettings {
  printerKind: 'preview' | 'windows';
  printerName: string | null;
  paperWidth: 32 | 48;
}

interface Row {
  tax_status: 'non_vat' | 'vat';
  vat_rate: number;
  scpwd_rate: number;
  scpwd_vat_removal: number;
  printer_kind: 'preview' | 'windows';
  printer_name: string | null;
  paper_width: 32 | 48;
}

export function readSalesSettings(db: Db): SalesSettings {
  const r = db
    .prepare(
      `SELECT tax_status, vat_rate, scpwd_rate, scpwd_vat_removal, printer_kind, printer_name,
         paper_width FROM sales_settings WHERE id = 1`,
    )
    .get() as Row;
  return {
    taxStatus: r.tax_status,
    vatRate: r.vat_rate,
    scpwdRate: r.scpwd_rate,
    scpwdVatRemoval: r.scpwd_vat_removal === 1,
    printerKind: r.printer_kind,
    printerName: r.printer_name,
    paperWidth: r.paper_width,
  };
}

const PERMISSION: Record<keyof SalesSettings, Permission> = {
  taxStatus: 'settings.sales',
  vatRate: 'settings.sales',
  scpwdRate: 'settings.sales',
  scpwdVatRemoval: 'settings.sales',
  printerKind: 'printer.configure',
  printerName: 'printer.configure',
  paperWidth: 'printer.configure',
};

const COLUMN: Record<keyof SalesSettings, string> = {
  taxStatus: 'tax_status',
  vatRate: 'vat_rate',
  scpwdRate: 'scpwd_rate',
  scpwdVatRemoval: 'scpwd_vat_removal',
  printerKind: 'printer_kind',
  printerName: 'printer_name',
  paperWidth: 'paper_width',
};

export function salesSettingsCommands(clock: Clock) {
  return [
    defineCommand({
      type: 'sales.getSettings',
      kind: 'R',
      payload: COMMANDS['sales.getSettings'].payload,
      execute: ({ db }) => readSalesSettings(db),
    }),
    defineCommand({
      type: 'sales.updateSettings',
      kind: 'W',
      payload: COMMANDS['sales.updateSettings'].payload,
      execute: (args) => {
        const changes = args.payload as Partial<SalesSettings>;
        const keys = Object.keys(changes) as Array<keyof SalesSettings>;
        // Every part must be allowed before anything changes (refused as a whole).
        let actor = args.ctx.actor;
        for (const permission of new Set(keys.map((k) => PERMISSION[k])))
          actor = authorize(args, permission);
        const current = readSalesSettings(args.db);
        const next = { ...current, ...changes };
        if (next.printerKind === 'windows' && !next.printerName)
          throw new Rejection('VALIDATION', 'Choose a Windows printer by name', {
            details: { field: 'printerName' },
          });
        const before: Record<string, string | number | boolean | null> = {};
        const after: Record<string, string | number | boolean | null> = {};
        for (const k of keys) {
          if (current[k] === next[k]) continue;
          before[k] = current[k];
          after[k] = next[k];
        }
        if (Object.keys(after).length > 0)
          args.db
            .prepare(
              `UPDATE sales_settings SET ${Object.values(COLUMN)
                .map((c) => `${c} = ?`)
                .join(', ')}, updated_utc = ? WHERE id = 1`,
            )
            .run(
              ...(Object.keys(COLUMN) as Array<keyof SalesSettings>).map((k) =>
                typeof next[k] === 'boolean' ? (next[k] ? 1 : 0) : next[k],
              ),
              new Date(clock.nowMs()).toISOString(),
            );
        if (Object.keys(after).length > 0)
          args.audit({
            event: 'settings.changed',
            result: 'ok',
            actorUserId: actor?.userId ?? null,
            target: 'sales',
            detail: { before, after },
          });
        return {};
      },
    }),
  ];
}
