// S2/T025: the weight prompt for a weighed product (spec AC-304, FR-003): kg with up to 3 decimals.
import type { ProductView } from '@tindahanpos/contracts';
import { formatPeso, lineGross } from '@tindahanpos/domain';
import { useState, type FormEvent } from 'react';
import { quantityInput } from '../../lib/money-input.ts';
import { Button, TextField } from '../../ui/controls.tsx';

export function WeightDialog({
  product,
  onConfirm,
  onCancel,
}: {
  product: ProductView;
  onConfirm: (qtyMilli: number) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | undefined>();
  const parsed = quantityInput(text, 'kg');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!parsed.ok) return setError(parsed.message);
    if (lineGross(product.price, parsed.value) < 1)
      return setError('The amount rounds to ₱0.00. Enter a larger weight.');
    onConfirm(parsed.value);
  };
  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
      className="flex flex-col gap-3 rounded-well border border-ink bg-paper-2 p-4"
      aria-label={`Weight of ${product.name}`}
      data-testid="weight-dialog"
    >
      <h2 className="font-semibold text-ink">
        {product.name} · {formatPeso(product.price)} per kg
      </h2>
      <TextField
        label="Weight in kg (up to 3 decimals)"
        autoFocus
        inputMode="decimal"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setError(undefined);
        }}
        error={error}
        data-testid="weight"
      />
      {parsed.ok && (
        <p className="tabular-nums text-muted">
          Amount {formatPeso(lineGross(product.price, parsed.value))}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit">Add to cart</Button>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
