// S2/T025: the cart lines (spec AC-301–AC-306, FR-026). Quantity changes, pack ↔ piece, remove, and
// the negative-stock warning on the line (text and an icon, never colour alone).
import type { PricedLine } from '@tindahanpos/domain';
import { formatPeso, formatQuantity } from '@tindahanpos/domain';
import { useState } from 'react';
import { quantityInput } from '../../lib/money-input.ts';
import { Button, ErrorIcon } from '../../ui/controls.tsx';
import type { Cart } from './cart.ts';

const UNIT_TEXT = { piece: 'pc', pack: 'pack', kg: 'kg' } as const;

export function CartTable({
  cart,
  priced,
  warnings,
  onQuantity,
  onUnit,
  onRemove,
  readOnly = false,
}: {
  cart: Cart;
  priced: PricedLine[] | null;
  warnings: Set<string>;
  onQuantity: (key: string, qtyMilli: number) => void;
  onUnit: (key: string, unit: 'pack' | 'piece') => void;
  onRemove: (key: string) => void;
  /** While paying or while a sale is being saved, the cart cannot change (FR-023a). */
  readOnly?: boolean;
}) {
  if (cart.lines.length === 0)
    return (
      <p
        className="rounded-well border border-dashed border-rule px-4 py-10 text-center text-muted"
        data-testid="cart-empty"
      >
        The cart is empty. Scan or search for a product.
      </p>
    );
  return (
    <table className="w-full border-collapse" data-testid="cart">
      <thead>
        <tr className="border-b border-rule text-left text-label text-muted">
          <th className="py-2 font-normal">Item</th>
          <th className="py-2 font-normal">Quantity</th>
          <th className="py-2 text-right font-normal">Price</th>
          <th className="py-2 text-right font-normal">Amount</th>
          <th className="py-2">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {cart.lines.map((l, i) => {
          const product = cart.products[l.productId]!;
          const line = priced?.[i];
          return (
            <tr key={l.key} className="border-b border-rule-2 align-top" data-testid="cart-line">
              <td className="py-2 pr-2">
                <div className="font-semibold text-ink">{product.name}</div>
                {line && line.discount > 0 && (
                  <div className="text-label text-muted">
                    {line.vatRemoved > 0 && <>VAT removed −{formatPeso(line.vatRemoved)} · </>}
                    Discount −{formatPeso(line.discount)}
                  </div>
                )}
                {warnings.has(l.key) && (
                  <div
                    className="flex gap-1 text-label text-warning-soft-ink"
                    data-testid="stock-warning"
                  >
                    <ErrorIcon />
                    <span>Stock will go below zero. You can still sell it.</span>
                  </div>
                )}
              </td>
              <td className="py-2 pr-2">
                <Quantity
                  key={`${l.key}-${l.qtyMilli}-${l.unit}`}
                  label={`Quantity of ${product.name}`}
                  unit={l.unit}
                  qtyMilli={l.qtyMilli}
                  readOnly={readOnly}
                  onChange={(q) => onQuantity(l.key, q)}
                />
                {product.sellType === 'pack' && !readOnly && (
                  <button
                    type="button"
                    className="mt-1 text-label text-accent underline"
                    onClick={() => onUnit(l.key, l.unit === 'pack' ? 'piece' : 'pack')}
                  >
                    Sell by {l.unit === 'pack' ? 'piece' : 'pack'}
                  </button>
                )}
              </td>
              <td className="py-2 pr-2 text-right tabular-nums">
                {formatPeso(l.unitPrice)}
                <span className="text-label text-muted"> / {UNIT_TEXT[l.unit]}</span>
              </td>
              <td className="py-2 pr-2 text-right font-semibold tabular-nums">
                {line ? formatPeso(line.gross) : '—'}
              </td>
              <td className="py-2 text-right">
                {!readOnly && (
                  <Button
                    variant="secondary"
                    aria-label={`Remove ${product.name}`}
                    onClick={() => onRemove(l.key)}
                  >
                    Remove
                  </Button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Quantity({
  label,
  unit,
  qtyMilli,
  readOnly,
  onChange,
}: {
  label: string;
  unit: 'piece' | 'pack' | 'kg';
  qtyMilli: number;
  readOnly: boolean;
  onChange: (qtyMilli: number) => void;
}) {
  const [text, setText] = useState(formatQuantity(qtyMilli, unit === 'kg'));
  const [error, setError] = useState<string | null>(null);
  const commit = () => {
    const r = quantityInput(text, unit);
    if (!r.ok) return setError(r.message);
    setError(null);
    if (r.value !== qtyMilli) onChange(r.value);
  };
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <input
          aria-label={label}
          aria-invalid={error ? true : undefined}
          inputMode="decimal"
          readOnly={readOnly}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            }
          }}
          className={`h-10 w-24 rounded-control border bg-paper px-2 text-right tabular-nums ${error ? 'border-danger' : 'border-field'}`}
        />
        <span className="text-label text-muted">{UNIT_TEXT[unit]}</span>
      </div>
      {error && (
        <span className="text-label text-danger-soft-ink" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
