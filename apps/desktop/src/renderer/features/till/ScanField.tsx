// S2/T025: the one scan/search field of the till (spec FR-006, AC-301, AC-302; research R-205). A
// scanner types the code and Enter, like a keyboard. Enter looks the text up as a barcode first, then
// as a name fragment; several name matches are picked with the arrow keys and Enter.
import type { ProductView } from '@tindahanpos/contracts';
import { formatPeso } from '@tindahanpos/domain';
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from 'react';
import { errorText, query } from '../../lib/pos.ts';
import { Message } from '../../ui/controls.tsx';

export interface ScanFieldHandle {
  focus: () => void;
}

const BARCODE = /^[0-9A-Za-z]{4,32}$/;

export function ScanField({
  onPick,
  disabled = false,
  handle,
}: {
  /** Returns false when the till now asks something first (a weight): later scans wait. */
  onPick: (product: ProductView) => boolean;
  disabled?: boolean;
  handle?: Ref<ScanFieldHandle>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [matches, setMatches] = useState<ProductView[]>([]);
  const [active, setActive] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  // Scans are looked up one after another, in order: a scanner can send the next code before the
  // previous lookup has answered, and no scan may be lost.
  const queue = useRef<string[]>([]);
  const running = useRef(false);
  // Queued scans wait while the till asks for a weight, takes payment or saves a sale, so none
  // replaces another or lands in a cart that is about to be cleared (review S2).
  const held = useRef(disabled);
  useImperativeHandle(handle, () => ({ focus: () => input.current?.focus() }));

  const pick = (p: ProductView) => {
    setMatches([]);
    setMessage(null);
    if (!onPick(p)) held.current = true;
    input.current?.focus();
  };

  const lookOne = async (t: string) => {
    if (BARCODE.test(t)) {
      const r = await query<{ products: ProductView[] }>('product.lookup', { barcode: t });
      if (!r.ok) return setMessage(errorText(r.error));
      if (r.result.products[0]) return pick(r.result.products[0]);
    }
    if (t.length < 2) return setMessage('Type at least 2 letters of the name, or scan a barcode.');
    const r = await query<{ products: ProductView[] }>('product.lookup', { query: t });
    if (!r.ok) return setMessage(errorText(r.error));
    const found = r.result.products;
    if (found.length === 0)
      // AC-302: say so, keep the cart, and ready the field for the next scan.
      return setMessage(`No product found for "${t}". Check the code or search by name.`);
    if (found.length === 1) return pick(found[0]!);
    setMatches(found);
    setActive(0);
  };

  const drain = async () => {
    if (running.current) return;
    running.current = true;
    try {
      while (!held.current && queue.current.length > 0) {
        const t = queue.current.shift()!;
        setMessage(null);
        await lookOne(t);
      }
    } finally {
      running.current = false;
    }
  };

  useEffect(() => {
    held.current = disabled;
    if (!disabled) void drain();
    // drain reads only refs and stable setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  const look = () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    setMatches([]);
    queue.current.push(t);
    void drain();
  };

  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (matches[active] && text.trim() === '') pick(matches[active]);
      else look();
    } else if (e.key === 'ArrowDown' && matches.length) {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, matches.length - 1));
    } else if (e.key === 'ArrowUp' && matches.length) {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Escape') {
      setMatches([]);
      setMessage(null);
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor="scan" className="text-label text-muted">
        Scan a barcode or type a name, then press Enter
      </label>
      <input
        id="scan"
        ref={input}
        data-testid="scan"
        autoFocus
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setMatches([]);
        }}
        onKeyDown={keys}
        role="combobox"
        aria-expanded={matches.length > 0}
        aria-controls="scan-matches"
        aria-activedescendant={matches[active] ? `match-${matches[active].productId}` : undefined}
        className="h-12 rounded-control border border-field bg-paper px-3 text-figure text-ink"
      />
      {message && <Message>{message}</Message>}
      {matches.length > 0 && (
        <ul
          id="scan-matches"
          role="listbox"
          aria-label="Matching products"
          className="max-h-72 overflow-y-auto rounded-well border border-rule bg-paper"
          data-testid="scan-matches"
        >
          {matches.map((p, i) => (
            <li
              key={p.productId}
              id={`match-${p.productId}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(p);
              }}
              className={`flex cursor-pointer justify-between gap-4 px-3 py-2 ${i === active ? 'bg-accent-soft text-accent-soft-ink' : ''}`}
            >
              <span>{p.name}</span>
              <span className="tabular-nums">
                {formatPeso(p.price)}
                {p.sellType === 'weighed' ? ' / kg' : p.sellType === 'pack' ? ' / pack' : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
