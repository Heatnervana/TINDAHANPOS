// S2/T033, T037: Settings → "Sales and tax (unvalidated)" (owner, FR-040) and → "Receipt printer"
// (owner, manager; FR-032). The tax values are defaults from research that has not been reviewed; the
// screen says so and that the store confirms them.
import { formatRate } from '@tindahanpos/domain';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { errorText, Intent, query } from '../../lib/pos.ts';
import { Button, Message, TextField } from '../../ui/controls.tsx';

interface SalesSettings {
  taxStatus: 'non_vat' | 'vat';
  vatRate: number;
  scpwdRate: number;
  scpwdVatRemoval: boolean;
  printerKind: 'preview' | 'windows';
  printerName: string | null;
  paperWidth: 32 | 48;
}

/** "12" or "12.50" (percent, 2 decimals) → hundredths of a percent; null if not a rate. */
export function parseRate(text: string): number | null {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim().replace(/%$/, ''));
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border-t border-ink pt-4" aria-label={title}>
      <h2 className="text-body font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

function useSalesSettings() {
  const [s, setS] = useState<SalesSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void query<SalesSettings>('sales.getSettings').then((r) =>
      r.ok ? setS(r.result) : setError(errorText(r.error)),
    );
  }, []);
  return { s, error };
}

function useSave() {
  const intent = useRef(new Intent());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const save = async (payload: Record<string, unknown>) => {
    setBusy(true);
    const r = await intent.current.send('sales.updateSettings', payload);
    setBusy(false);
    setResult(r.ok ? { ok: true, text: 'Saved.' } : { ok: false, text: errorText(r.error) });
  };
  const feedback = result ? (
    result.ok ? (
      <p role="status">{result.text}</p>
    ) : (
      <Message>{result.text}</Message>
    )
  ) : null;
  return { busy, save, feedback };
}

export function SalesTaxSection() {
  const { s, error } = useSalesSettings();
  return (
    <Section title="Sales and tax (unvalidated)">
      {error && <Message>{error}</Message>}
      {s && <SalesTaxForm s={s} />}
    </Section>
  );
}

function SalesTaxForm({ s }: { s: SalesSettings }) {
  const [taxStatus, setTaxStatus] = useState(s.taxStatus);
  const [vatRate, setVatRate] = useState(formatRate(s.vatRate));
  const [scpwdRate, setScpwdRate] = useState(formatRate(s.scpwdRate));
  const [removal, setRemoval] = useState(s.scpwdVatRemoval);
  const [errors, setErrors] = useState<{ vat?: string; scpwd?: string }>({});
  const { busy, save, feedback } = useSave();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const vat = parseRate(vatRate);
    const disc = parseRate(scpwdRate);
    const next = {
      ...(vat === null || vat < 1 || vat > 5000 ? { vat: 'Type a rate from 0.01 to 50.00.' } : {}),
      ...(disc === null || disc > 10000 ? { scpwd: 'Type a rate from 0.00 to 100.00.' } : {}),
    };
    setErrors(next);
    if (next.vat || next.scpwd || vat === null || disc === null) return;
    void save({ taxStatus, vatRate: vat, scpwdRate: disc, scpwdVatRemoval: removal });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" data-testid="sales-tax-form">
      <p className="rounded-control bg-warning-soft px-3 py-2 text-warning-soft-ink" role="note">
        These values are defaults taken from research that has not been reviewed. The store is
        responsible for confirming them with its accountant before relying on them.
      </p>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-label text-muted">Tax status of the store</legend>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="tax"
            checked={taxStatus === 'non_vat'}
            onChange={() => setTaxStatus('non_vat')}
          />
          Non-VAT
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="tax"
            checked={taxStatus === 'vat'}
            onChange={() => setTaxStatus('vat')}
            data-testid="tax-vat"
          />
          VAT-registered
        </label>
      </fieldset>
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label="VAT rate (%)"
          inputMode="decimal"
          value={vatRate}
          onChange={(e) => setVatRate(e.target.value)}
          error={errors.vat}
        />
        <TextField
          label="Senior/PWD discount rate (%)"
          inputMode="decimal"
          value={scpwdRate}
          onChange={(e) => setScpwdRate(e.target.value)}
          error={errors.scpwd}
        />
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={removal} onChange={(e) => setRemoval(e.target.checked)} />
        Remove VAT before the senior/PWD discount (VAT store, VAT items only)
      </label>
      <div>
        <Button type="submit" disabled={busy} data-testid="sales-tax-save">
          Save sales and tax
        </Button>
      </div>
      {feedback}
    </form>
  );
}

export function PrinterSection() {
  const { s, error } = useSalesSettings();
  return (
    <Section title="Receipt printer">
      {error && <Message>{error}</Message>}
      {s && <PrinterForm s={s} />}
    </Section>
  );
}

function PrinterForm({ s }: { s: SalesSettings }) {
  const [kind, setKind] = useState(s.printerKind);
  const [name, setName] = useState(s.printerName ?? '');
  const [width, setWidth] = useState(s.paperWidth);
  const [error, setError] = useState<string | undefined>();
  const { busy, save, feedback } = useSave();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (kind === 'windows' && !name.trim())
      return setError('Type the printer name as Windows shows it.');
    setError(undefined);
    void save({
      printerKind: kind,
      printerName: kind === 'windows' ? name.trim() : null,
      paperWidth: width,
    });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" data-testid="printer-form">
      <fieldset className="flex flex-col gap-2">
        <legend className="text-label text-muted">Where receipts go</legend>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="printer"
            checked={kind === 'preview'}
            onChange={() => setKind('preview')}
            data-testid="printer-preview"
          />
          Preview on screen (saved as text for 30 days)
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="printer"
            checked={kind === 'windows'}
            onChange={() => setKind('windows')}
            data-testid="printer-windows"
          />
          A receipt printer installed in Windows
        </label>
      </fieldset>
      {kind === 'windows' && (
        <TextField
          label="Printer name (as in Windows Settings → Printers)"
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={error}
          hint="Real receipt printers have not been tested with TindahanPOS yet."
          data-testid="printer-name"
        />
      )}
      <fieldset className="flex gap-4">
        <legend className="text-label text-muted">Paper width</legend>
        {([48, 32] as const).map((w) => (
          <label key={w} className="flex items-center gap-2">
            <input
              type="radio"
              name="width"
              checked={width === w}
              onChange={() => setWidth(w)}
              data-testid={`width-${w}`}
            />
            {w === 48 ? '80 mm (48 characters)' : '58 mm (32 characters)'}
          </label>
        ))}
      </fieldset>
      <div>
        <Button type="submit" disabled={busy} data-testid="printer-save">
          Save printer
        </Button>
      </div>
      {feedback}
    </form>
  );
}
