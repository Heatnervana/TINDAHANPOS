// S2/T014: add or edit a product (spec US1 FR-001–FR-005). The sell type is fixed once saved;
// opening stock can be typed only while the product has no stock movement (the service decides).
import type { ProductView } from '@tindahanpos/contracts';
import { formatAmount, formatQuantity } from '@tindahanpos/domain';
import { useRef, useState, type FormEvent } from 'react';
import { pesoInput, quantityInput } from '../../lib/money-input.ts';
import { errorText, Intent } from '../../lib/pos.ts';
import { Button, Message, TextField } from '../../ui/controls.tsx';

const peso = (c: number | null | undefined) =>
  c === null || c === undefined ? '' : formatAmount(c);

export function ProductForm({
  product,
  onSaved,
  onCancel,
}: {
  product: ProductView | null;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const editing = product !== null;
  const [name, setName] = useState(product?.name ?? '');
  const [sellType, setSellType] = useState<ProductView['sellType']>(product?.sellType ?? 'piece');
  const [price, setPrice] = useState(peso(product?.price));
  const [perPack, setPerPack] = useState(product?.piecesPerPack?.toString() ?? '');
  const [piecePrice, setPiecePrice] = useState(peso(product?.piecePrice));
  const [taxClass, setTaxClass] = useState<ProductView['taxClass']>(product?.taxClass ?? 'taxable');
  const [eligible, setEligible] = useState(product?.scpwdEligible ?? true);
  const [barcodes, setBarcodes] = useState((product?.barcodes ?? []).join(' '));
  const [opening, setOpening] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const intent = useRef(new Intent());
  const baseUnit = sellType === 'weighed' ? 'kg' : 'piece';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const err: Record<string, string> = {};
    const n = name.trim();
    if (n.length < 1 || n.length > 60) err['name'] = 'Type a name of 1–60 characters.';
    const p = pesoInput(price, { min: 1, label: 'the price' });
    if (!p.ok) err['price'] = p.message;
    let packs: number | undefined;
    let pp: number | undefined;
    if (sellType === 'pack') {
      const k = Number(perPack);
      if (!Number.isInteger(k) || k < 2 || k > 1000)
        err['perPack'] = 'Type a whole number from 2 to 1000.';
      else packs = k;
      const q = pesoInput(piecePrice, { min: 1, label: 'the piece price' });
      if (!q.ok) err['piecePrice'] = q.message;
      else pp = q.value;
    }
    const codes = barcodes.split(/[\s,]+/).filter(Boolean);
    if (codes.some((c) => !/^[0-9A-Za-z]{4,32}$/.test(c)))
      err['barcodes'] = 'Each barcode is 4–32 letters or digits; separate them with spaces.';
    let openingMilli: number | undefined;
    if (opening.trim()) {
      const o = quantityInput(opening, baseUnit);
      if (!o.ok) err['opening'] = o.message;
      else openingMilli = o.value;
    }
    setErrors(err);
    if (Object.keys(err).length > 0 || !p.ok) return;
    setBusy(true);
    let r;
    if (!editing) {
      r = await intent.current.send('product.create', {
        name: n,
        sellType,
        price: p.value,
        ...(packs !== undefined ? { piecesPerPack: packs } : {}),
        ...(pp !== undefined ? { piecePrice: pp } : {}),
        taxClass,
        scpwdEligible: eligible,
        barcodes: codes,
        ...(openingMilli !== undefined ? { openingStockMilli: openingMilli } : {}),
      });
    } else {
      const before = new Set(product.barcodes);
      const after = new Set(codes);
      const change: Record<string, unknown> = { productId: product.productId };
      if (n !== product.name) change['name'] = n;
      if (p.value !== product.price) change['price'] = p.value;
      if (pp !== undefined && pp !== product.piecePrice) change['piecePrice'] = pp;
      if (taxClass !== product.taxClass) change['taxClass'] = taxClass;
      if (eligible !== product.scpwdEligible) change['scpwdEligible'] = eligible;
      const add = codes.filter((c) => !before.has(c));
      const remove = product.barcodes.filter((c) => !after.has(c));
      if (add.length) change['addBarcodes'] = add;
      if (remove.length) change['removeBarcodes'] = remove;
      if (openingMilli !== undefined) change['openingStockMilli'] = openingMilli;
      if (Object.keys(change).length === 1) {
        setBusy(false);
        return onCancel();
      }
      r = await intent.current.send('product.update', change);
    }
    setBusy(false);
    if (!r.ok) {
      const field = r.error.details?.['field'];
      if (r.error.code === 'VALIDATION' && typeof field === 'string')
        setMessage(`${errorText(r.error)} (${field})`);
      else setMessage(errorText(r.error));
      return;
    }
    onSaved();
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
      className="flex flex-col gap-4 rounded-well border border-ink p-4"
      aria-label={editing ? `Edit ${product.name}` : 'Add a product'}
      data-testid="product-form"
    >
      <h2 className="font-display text-heading font-bold">
        {editing ? `Edit ${product.name}` : 'Add a product'}
      </h2>
      <TextField
        label="Name"
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={errors['name']}
        data-testid="product-name"
      />
      <fieldset className="flex flex-col gap-2">
        <legend className="text-label text-muted">
          How it is sold{editing ? ' (fixed once saved)' : ''}
        </legend>
        <div className="flex flex-wrap gap-4">
          {(
            [
              ['piece', 'By the piece'],
              ['pack', 'By the pack, also by the piece (tingi)'],
              ['weighed', 'By weight (kg)'],
            ] as const
          ).map(([v, label]) => (
            <label key={v} className="flex items-center gap-2">
              <input
                type="radio"
                name="sellType"
                disabled={editing}
                checked={sellType === v}
                onChange={() => setSellType(v)}
                data-testid={`sell-${v}`}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label={
            sellType === 'weighed'
              ? 'Price per kg (VAT included if any)'
              : sellType === 'pack'
                ? 'Pack price'
                : 'Price'
          }
          inputMode="decimal"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          error={errors['price']}
          data-testid="product-price"
        />
        {sellType === 'pack' && (
          <>
            <TextField
              label="Pieces per pack"
              inputMode="numeric"
              disabled={editing}
              value={perPack}
              onChange={(e) => setPerPack(e.target.value)}
              error={errors['perPack']}
              data-testid="product-per-pack"
            />
            <TextField
              label="Piece price"
              inputMode="decimal"
              value={piecePrice}
              onChange={(e) => setPiecePrice(e.target.value)}
              error={errors['piecePrice']}
              data-testid="product-piece-price"
            />
          </>
        )}
      </div>
      <TextField
        label="Barcodes (optional, separated by spaces)"
        value={barcodes}
        onChange={(e) => setBarcodes(e.target.value)}
        error={errors['barcodes']}
        data-testid="product-barcodes"
      />
      <div className="flex flex-wrap gap-6">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={taxClass === 'exempt'}
            onChange={(e) => setTaxClass(e.target.checked ? 'exempt' : 'taxable')}
          />
          VAT-exempt item
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={eligible}
            onChange={(e) => setEligible(e.target.checked)}
          />
          Senior/PWD discount applies
        </label>
      </div>
      {(!editing || product.stockMilli === 0) && (
        <TextField
          label={`Opening stock in ${baseUnit === 'kg' ? 'kg' : 'pieces'} (optional, only before the first sale)`}
          inputMode="decimal"
          value={opening}
          onChange={(e) => setOpening(e.target.value)}
          error={errors['opening']}
          {...(editing
            ? { hint: `Now: ${formatQuantity(product.stockMilli, baseUnit === 'kg')}` }
            : {})}
          data-testid="product-opening"
        />
      )}
      {message && <Message>{message}</Message>}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy} data-testid="product-save">
          {editing ? 'Save changes' : 'Add product'}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
