// S2/T014: the product list (spec US1 AC-101–AC-107). Search, add, edit, turn off and on; stock of a
// pack product is shown as packs and pieces (AC-103).
import type { ProductView } from '@tindahanpos/contracts';
import { formatPeso, formatQuantity, mulDivRound } from '@tindahanpos/domain';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText, Intent, query } from '../../lib/pos.ts';
import { Button, Message, TextField } from '../../ui/controls.tsx';
import { ProductForm } from './ProductForm.tsx';

/** Stock as the shelf sees it: packs and pieces, pieces, or kg. Negative stock shows a minus sign. */
export function stockText(
  p: Pick<ProductView, 'sellType' | 'piecesPerPack' | 'stockMilli'>,
): string {
  if (p.sellType === 'weighed') return `${formatQuantity(p.stockMilli, true)} kg`;
  // Piece and pack stock is whole pieces (FR-003a), so this is exact.
  const pieces = mulDivRound(p.stockMilli, 1, 1000);
  if (p.sellType === 'pack' && p.piecesPerPack) {
    const sign = pieces < 0 ? '−' : '';
    const a = Math.abs(pieces);
    const packs = Math.floor(a / p.piecesPerPack);
    const rest = a - packs * p.piecesPerPack;
    return `${sign}${packs} pack${packs === 1 ? '' : 's'} + ${rest} pc`;
  }
  return `${pieces < 0 ? '−' : ''}${Math.abs(pieces)} pc`;
}

export function ProductsScreen() {
  const [products, setProducts] = useState<ProductView[] | null>(null);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<ProductView | 'new' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const toggles = useRef(new Map<string, Intent>());

  const load = useCallback(async (q: string) => {
    const r = await query<ProductView[]>('product.list', {
      includeInactive: true,
      ...(q.trim() ? { query: q.trim() } : {}),
    });
    if (!r.ok) return setMessage(errorText(r.error));
    setProducts(r.result);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void load(search), 200);
    return () => clearTimeout(t);
  }, [search, load]);

  const toggle = async (p: ProductView) => {
    let intent = toggles.current.get(p.productId);
    if (!intent) toggles.current.set(p.productId, (intent = new Intent()));
    const r = await intent.send('product.update', { productId: p.productId, active: !p.active });
    if (r.ok || !r.error.retryable) toggles.current.delete(p.productId);
    if (!r.ok) return setMessage(errorText(r.error));
    void load(search);
  };

  return (
    <main className="flex flex-1 justify-center overflow-y-auto px-6 py-8">
      <section className="flex w-full max-w-5xl flex-col gap-4" aria-labelledby="screen-title">
        <div className="flex items-end justify-between gap-4">
          <h1 id="screen-title" className="font-display text-heading font-bold">
            Products
          </h1>
          <Button onClick={() => setEditing('new')} data-testid="add-product">
            Add a product
          </Button>
        </div>
        {editing && (
          <ProductForm
            product={editing === 'new' ? null : editing}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              void load(search);
            }}
          />
        )}
        <TextField
          label="Search by name"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          data-testid="product-search"
        />
        {message && <Message>{message}</Message>}
        {products === null ? (
          <p className="text-muted">Loading…</p>
        ) : products.length === 0 ? (
          <p className="text-muted" data-testid="no-products">
            No products yet. Add the items you sell, with their shelf price.
          </p>
        ) : (
          <table className="w-full border-collapse" data-testid="products">
            <thead>
              <tr className="border-b border-rule text-left text-label text-muted">
                <th className="py-2 font-normal">Name</th>
                <th className="py-2 text-right font-normal">Price</th>
                <th className="py-2 font-normal">Barcodes</th>
                <th className="py-2 text-right font-normal">Stock</th>
                <th className="py-2 font-normal">Status</th>
                <th className="py-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {products.map((p) => (
                <tr
                  key={p.productId}
                  className={`border-b border-rule-2 ${p.active ? '' : 'text-muted'}`}
                  data-testid="product-row"
                >
                  <td className="py-2">{p.name}</td>
                  <td className="py-2 text-right tabular-nums">
                    {formatPeso(p.price)}
                    {p.sellType === 'weighed' && ' / kg'}
                    {p.sellType === 'pack' && (
                      <div className="text-label text-muted">
                        pack of {p.piecesPerPack}; {formatPeso(p.piecePrice ?? 0)} / pc
                      </div>
                    )}
                  </td>
                  <td className="py-2 text-label">{p.barcodes.join(', ') || '—'}</td>
                  <td
                    className={`py-2 text-right tabular-nums ${p.stockMilli < 0 ? 'font-semibold text-danger-soft-ink' : ''}`}
                    data-testid="product-stock"
                  >
                    {stockText(p)}
                  </td>
                  <td className="py-2">{p.active ? 'On sale' : 'Turned off'}</td>
                  <td className="flex justify-end gap-2 py-2">
                    <Button variant="secondary" onClick={() => setEditing(p)}>
                      Edit
                    </Button>
                    <Button variant="secondary" onClick={() => void toggle(p)}>
                      {p.active ? 'Turn off' : 'Turn on'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
