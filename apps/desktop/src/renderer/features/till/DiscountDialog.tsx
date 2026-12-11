// S2/T037: the senior citizen / PWD discount on the sale (spec US5 FR-040–FR-042). The rate and the
// VAT rule are settings that have not been checked by a qualified reviewer; the screen says so and
// claims nothing more.
import { useState, type FormEvent } from 'react';
import { Button, TextField } from '../../ui/controls.tsx';
import type { Discount } from './cart.ts';

export function DiscountDialog({
  current,
  ratePercent,
  onApply,
  onRemove,
  onCancel,
}: {
  current: Discount | null;
  ratePercent: string;
  onApply: (d: Discount) => void;
  onRemove: () => void;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<Discount['kind']>(current?.kind ?? 'senior');
  const [idNumber, setIdNumber] = useState(current?.idNumber ?? '');
  const [name, setName] = useState(current?.name ?? '');
  const [errors, setErrors] = useState<{ id?: string; name?: string }>({});
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const id = idNumber.trim();
    const n = name.trim();
    const next = {
      ...(id.length < 4 || id.length > 30 ? { id: 'Type the ID number (4–30 characters).' } : {}),
      ...(n.length < 1 || n.length > 80 ? { name: 'Type the name on the ID.' } : {}),
    };
    setErrors(next);
    if (next.id || next.name) return;
    onApply({ kind, idNumber: id, name: n });
  };
  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
      className="flex flex-col gap-3 rounded-well border border-ink bg-paper-2 p-4"
      aria-label="Senior citizen or PWD discount"
      data-testid="discount-dialog"
    >
      <h2 className="font-semibold text-ink">Senior citizen or PWD discount</h2>
      <p className="text-label text-muted">
        {ratePercent} on eligible items, as set by the owner. These rules have not been checked by a
        qualified reviewer yet.
      </p>
      <fieldset className="flex gap-4">
        <legend className="sr-only">Discount type</legend>
        {(['senior', 'pwd'] as const).map((k) => (
          <label key={k} className="flex items-center gap-2">
            <input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} />
            {k === 'senior' ? 'Senior citizen' : 'PWD'}
          </label>
        ))}
      </fieldset>
      <TextField
        label="ID number"
        autoFocus
        value={idNumber}
        onChange={(e) => setIdNumber(e.target.value)}
        error={errors.id}
        data-testid="discount-id"
      />
      <TextField
        label="Name on the ID"
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={errors.name}
        data-testid="discount-name"
      />
      <div className="flex gap-2">
        <Button type="submit">Apply discount</Button>
        {current && (
          <Button variant="secondary" onClick={onRemove}>
            Remove discount
          </Button>
        )}
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
