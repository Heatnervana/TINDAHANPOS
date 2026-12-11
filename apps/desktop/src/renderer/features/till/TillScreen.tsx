// S2/T025: the till (spec US3, FR-020–FR-029, FR-061; research R-205, R-206, R-208). One scan field,
// the cart, the total always in view, payment, and the result. On mount (start, unlock, a new person)
// it first asks for a completed sale this person has not seen yet (FR-029). The cart lives in this
// component only, so it is dropped when the person changes or the screen locks.
import type { ProductView, SaleView } from '@tindahanpos/contracts';
import {
  formatPeso,
  formatRate,
  type PaymentInput,
  type PricingSettings,
  type Settlement,
} from '@tindahanpos/domain';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { errorText, Intent, query, type Outcome, type SignedIn } from '../../lib/pos.ts';
import { Button, Message } from '../../ui/controls.tsx';
import { CloseShift, OpenShift, sinceText, type CurrentShift } from '../shift/ShiftPanel.tsx';
import { CartTable } from './CartTable.tsx';
import { afterCompletion } from './completion.ts';
import {
  addProduct,
  changeQuantity,
  changeUnit,
  completionPayload,
  emptyCart,
  priceCart,
  removeLine,
  repriceLines,
  stockWarnings,
  type Cart,
  type CartProduct,
} from './cart.ts';
import { DiscountDialog } from './DiscountDialog.tsx';
import { PaymentDialog } from './PaymentDialog.tsx';
import { ReceiptsPanel } from './ReceiptsPanel.tsx';
import { SaleResult } from './SaleResult.tsx';
import { ScanField, type ScanFieldHandle } from './ScanField.tsx';
import { WeightDialog } from './WeightDialog.tsx';

type Mode =
  | { kind: 'cart' }
  | { kind: 'weight'; product: ProductView }
  | { kind: 'discount' }
  | { kind: 'pay' }
  // The sale was sent but no answer came back: it may be saved. Only the same request may be sent
  // again (same opId), so it is never saved twice (FR-023a, FR-029).
  | { kind: 'unsure' }
  | { kind: 'closeShift' }
  | { kind: 'receipts' };

type Load =
  | { kind: 'loading' }
  | { kind: 'failed'; text: string }
  | {
      kind: 'ready';
      settings: PricingSettings;
      shift: CurrentShift | null;
      pending: SaleView | null;
    };

const toCartProduct = (p: ProductView): CartProduct => ({
  productId: p.productId,
  name: p.name,
  sellType: p.sellType,
  price: p.price,
  piecesPerPack: p.piecesPerPack,
  piecePrice: p.piecePrice,
  taxClass: p.taxClass,
  scpwdEligible: p.scpwdEligible,
  stockMilli: p.stockMilli,
});

/** What the till needs first: pricing settings, the shift, and an unseen completed sale (FR-029). */
async function fetchTill(): Promise<Load> {
  const [settings, shift, pending] = await Promise.all([
    query<PricingSettings>('sales.getSettings'),
    query<{ shift: CurrentShift | null }>('shift.current'),
    query<{ sale: SaleView | null }>('sale.pendingResult'),
  ]);
  if (!settings.ok) return { kind: 'failed', text: errorText(settings.error) };
  if (!shift.ok) return { kind: 'failed', text: errorText(shift.error) };
  if (!pending.ok) return { kind: 'failed', text: errorText(pending.error) };
  return {
    kind: 'ready',
    settings: settings.result,
    shift: shift.result.shift,
    pending: pending.result.sale,
  };
}

export function TillScreen({ me, storeName }: { me: SignedIn; storeName: string }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [cart, setCart] = useState<Cart>(emptyCart);
  const [mode, setMode] = useState<Mode>({ kind: 'cart' });
  const [message, setMessage] = useState<string | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const scan = useRef<ScanFieldHandle>(null);
  // FR-023a: one opId per completion until any answer; after a refusal the next one is new.
  const completion = useRef(new Intent());
  // The exact completion request last sent, for "Check again" after a lost answer.
  const sent = useRef<ReturnType<typeof completionPayload> | null>(null);
  const canCloseAny = me.permissions.includes('shift.closeAny');

  const reload = useCallback(() => void fetchTill().then(setLoad), []);
  useEffect(() => {
    let live = true;
    void fetchTill().then((l) => live && setLoad(l));
    return () => {
      live = false;
    };
  }, []);

  const settings = load.kind === 'ready' ? load.settings : null;
  const priced = useMemo(
    () => (settings && cart.lines.length > 0 ? priceCart(cart, settings) : null),
    [cart, settings],
  );
  const warnings = useMemo(() => stockWarnings(cart), [cart]);
  const net = priced?.ok ? priced.sale.net : 0;

  const back = () => {
    setMode({ kind: 'cart' });
    setTimeout(() => scan.current?.focus(), 0);
  };

  /** False when the till asks for a weight first: the scan field holds later scans. */
  const pick = (p: ProductView): boolean => {
    setMessage(null);
    if (p.sellType === 'weighed') {
      setMode({ kind: 'weight', product: p });
      return false;
    }
    try {
      setCart((c) => addProduct(c, toCartProduct(p)));
    } catch (e) {
      setMessage((e as Error).message);
    }
    return true;
  };

  const edit = (f: () => Cart) => {
    try {
      setCart(f());
      setMessage(null);
    } catch (e) {
      setMessage((e as Error).message);
    }
  };

  // F9 pays, F8 opens the discount (keyboard-only selling, FR-061). A layout effect: the listener
  // sees the new cart before anything can see it on screen. With useEffect, F8 pressed just after a
  // scan could reach the old listener, with an empty cart, and do nothing (flaky s2-scpwd e2e).
  useLayoutEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (mode.kind !== 'cart' || load.kind !== 'ready' || load.pending || !load.shift?.mine)
        return;
      if (e.key === 'F9' && cart.lines.length > 0 && priced?.ok) {
        e.preventDefault();
        setPayError(null);
        setMode({ kind: 'pay' });
      } else if (e.key === 'F8' && cart.lines.length > 0) {
        e.preventDefault();
        setMode({ kind: 'discount' });
      }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [mode, load, cart, priced]);

  const complete = (shiftId: string, payments: PaymentInput[], s: Settlement) => {
    if (!priced?.ok) return;
    sent.current = completionPayload(cart, shiftId, payments, {
      net: priced.sale.net,
      change: s.change,
    });
    void send();
  };

  /** Sends the completion request; after a lost answer the very same request goes again. */
  const send = async () => {
    if (!sent.current) return;
    setBusy(true);
    await finish(await completion.current.send<{ saleId: string }>('sale.complete', sent.current));
  };

  const finish = async (r: Outcome<{ saleId: string }>) => {
    const next = afterCompletion(r);
    if (next.kind !== 'unsure') sent.current = null;
    switch (next.kind) {
      case 'unsure':
        // No answer: the sale may be saved. The cart and payment stay locked until we know.
        setBusy(false);
        setPayError(null);
        setMode({ kind: 'unsure' });
        return;
      case 'reprice':
        // The cart stays (FR-023a); the changed prices are taken into it to check again.
        setBusy(false);
        setCart((c) => repriceLines(c, next.lines));
        setMode({ kind: 'cart' });
        setMessage(next.message);
        return;
      case 'reload':
        setBusy(false);
        setMode({ kind: 'cart' });
        setMessage(next.message);
        void reload();
        return;
      case 'payError':
        setBusy(false);
        setPayError(next.message);
        setMode({ kind: 'pay' });
        return;
      case 'done': {
        const sale = await query<SaleView>('sale.get', { saleId: next.saleId });
        setBusy(false);
        setCart(emptyCart());
        setMode({ kind: 'cart' });
        if (sale.ok && load.kind === 'ready') setLoad({ ...load, pending: sale.result });
        else void reload();
      }
    }
  };

  if (load.kind === 'loading') return <main className="flex-1" aria-busy="true" />;
  if (load.kind === 'failed')
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
        <Message>{load.text}</Message>
        <Button onClick={() => void reload()}>Try again</Button>
      </main>
    );

  const { shift, pending } = load;
  const header = (
    <div className="flex flex-wrap items-center gap-3 border-b border-rule pb-3">
      <div className="mr-auto">
        <h1 className="font-display text-figure font-bold text-ink">{storeName}</h1>
        <p className="text-label text-muted" data-testid="shift-status">
          {shift
            ? `Shift of ${shift.openedByName}, open since ${sinceText(shift.openedUtc)}`
            : 'No shift is open'}
        </p>
      </div>
      <Button
        variant="secondary"
        onClick={() => setMode({ kind: 'receipts' })}
        data-testid="open-receipts"
      >
        Receipts
      </Button>
      {shift && (shift.mine || canCloseAny) && (
        <Button
          variant="secondary"
          disabled={cart.lines.length > 0}
          title={cart.lines.length > 0 ? 'Finish or clear the cart first' : undefined}
          onClick={() => setMode({ kind: 'closeShift' })}
          data-testid="close-shift-open"
        >
          Close shift
        </Button>
      )}
    </div>
  );

  let body;
  if (pending) {
    body = (
      <SaleResult
        sale={pending}
        onDone={() => {
          setLoad({ ...load, pending: null });
          void reload();
          setTimeout(() => scan.current?.focus(), 0);
        }}
      />
    );
  } else if (mode.kind === 'receipts') {
    body = <ReceiptsPanel onClose={back} />;
  } else if (mode.kind === 'closeShift' && shift) {
    body = (
      <CloseShift
        shift={shift}
        onCancel={back}
        onClosed={() => {
          back();
          void reload();
        }}
      />
    );
  } else if (!shift) {
    body = <OpenShift onOpened={() => void reload()} />;
  } else if (!shift.mine) {
    body = (
      <div
        className="flex max-w-xl flex-col gap-3 rounded-well border border-ink p-4"
        data-testid="shift-not-mine"
      >
        <h2 className="font-display text-heading font-bold">
          This shift belongs to {shift.openedByName}
        </h2>
        <p>
          It has been open since {sinceText(shift.openedUtc)}. {shift.openedByName} must close it
          before you can sell{canCloseAny ? ', or you can close it now' : ''}.
        </p>
      </div>
    );
  } else {
    body = (
      <div className="grid flex-1 grid-cols-[minmax(0,1fr)_22rem] gap-6">
        <div className="flex flex-col gap-4">
          <ScanField handle={scan} onPick={pick} disabled={mode.kind !== 'cart' || busy} />
          {message && <Message>{message}</Message>}
          <CartTable
            readOnly={mode.kind !== 'cart' || busy}
            cart={cart}
            priced={priced?.ok ? priced.sale.lines : null}
            warnings={warnings}
            onQuantity={(key, q) => edit(() => changeQuantity(cart, key, q))}
            onUnit={(key, unit) => edit(() => changeUnit(cart, key, unit))}
            onRemove={(key) => edit(() => removeLine(cart, key))}
          />
        </div>
        <aside className="flex flex-col gap-4" aria-label="Total and payment">
          <div className="rounded-well bg-paper-2 p-4">
            {priced?.ok && (priced.sale.discount > 0 || priced.sale.vatRemoved > 0) && (
              <dl className="mb-2 grid grid-cols-2 gap-y-1 text-label tabular-nums">
                <dt>Gross</dt>
                <dd className="text-right">{formatPeso(priced.sale.gross)}</dd>
                {priced.sale.vatRemoved > 0 && (
                  <>
                    <dt>VAT removed</dt>
                    <dd className="text-right">−{formatPeso(priced.sale.vatRemoved)}</dd>
                  </>
                )}
                <dt>
                  {cart.discount?.kind === 'pwd' ? 'PWD discount' : 'Senior citizen discount'}
                </dt>
                <dd className="text-right">−{formatPeso(priced.sale.discount)}</dd>
              </dl>
            )}
            <p className="flex items-baseline justify-between">
              <span className="font-semibold">Total due</span>
              <span className="font-display text-[34px] font-bold tabular-nums" data-testid="total">
                {formatPeso(net)}
              </span>
            </p>
            {cart.discount && (
              <p className="text-label text-muted" data-testid="discount-applied">
                {cart.discount.kind === 'pwd' ? 'PWD' : 'Senior citizen'} discount:{' '}
                {cart.discount.name}
              </p>
            )}
          </div>
          {mode.kind === 'weight' && (
            <WeightDialog
              key={mode.product.productId}
              product={mode.product}
              onCancel={back}
              onConfirm={(q) => {
                edit(() => addProduct(cart, toCartProduct(mode.product), { qtyMilli: q }));
                back();
              }}
            />
          )}
          {mode.kind === 'discount' && (
            <DiscountDialog
              current={cart.discount}
              ratePercent={`${formatRate(load.settings.scpwdRate)}%`}
              onApply={(d) => {
                setCart((c) => ({ ...c, discount: d }));
                back();
              }}
              onRemove={() => {
                setCart((c) => ({ ...c, discount: null }));
                back();
              }}
              onCancel={back}
            />
          )}
          {mode.kind === 'pay' && priced?.ok && (
            <PaymentDialog
              net={priced.sale.net}
              busy={busy}
              error={payError}
              onCancel={back}
              onConfirm={(payments, s) => complete(shift.shiftId, payments, s)}
            />
          )}
          {mode.kind === 'unsure' && (
            <div
              className="flex flex-col gap-3 rounded-well border border-ink bg-paper-2 p-4"
              role="alertdialog"
              aria-labelledby="unsure-title"
              data-testid="sale-unsure"
            >
              <h2 id="unsure-title" className="font-semibold text-ink">
                No answer about this sale yet
              </h2>
              <p>
                It may already be saved. Press Check again: the same sale is sent again, and it is
                never saved twice. The cart cannot change until there is an answer.
              </p>
              <Button
                autoFocus
                disabled={busy}
                onClick={() => void send()}
                data-testid="check-again"
              >
                {busy ? 'Checking…' : 'Check again'}
              </Button>
            </div>
          )}
          {mode.kind === 'cart' && (
            <div className="flex flex-col gap-2">
              <Button
                disabled={!priced?.ok}
                onClick={() => {
                  setPayError(null);
                  setMode({ kind: 'pay' });
                }}
                data-testid="pay"
              >
                Pay <span className="ml-2 text-label opacity-80">F9</span>
              </Button>
              <Button
                variant="secondary"
                disabled={cart.lines.length === 0}
                onClick={() => setMode({ kind: 'discount' })}
                data-testid="discount"
              >
                Senior / PWD discount <span className="ml-2 text-label text-muted">F8</span>
              </Button>
              {confirmClear ? (
                <div
                  className="flex flex-col gap-2 rounded-well border border-ink p-3"
                  role="group"
                  aria-label="Clear the cart?"
                  data-testid="confirm-clear"
                >
                  <p>
                    Remove all {cart.lines.length} {cart.lines.length === 1 ? 'line' : 'lines'} from
                    the cart?
                  </p>
                  <div className="flex gap-2">
                    <Button
                      autoFocus
                      variant="secondary"
                      onClick={() => {
                        setConfirmClear(false);
                        scan.current?.focus();
                      }}
                      data-testid="keep-cart"
                    >
                      Keep the cart
                    </Button>
                    <Button
                      onClick={() => {
                        setConfirmClear(false);
                        setCart(emptyCart());
                        setMessage(null);
                        scan.current?.focus();
                      }}
                      data-testid="clear-cart-yes"
                    >
                      Clear it
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  variant="secondary"
                  disabled={cart.lines.length === 0}
                  onClick={() => setConfirmClear(true)}
                  data-testid="clear-cart"
                >
                  Clear the cart
                </Button>
              )}
              {priced && !priced.ok && cart.lines.length > 0 && <Message>{priced.why}</Message>}
            </div>
          )}
        </aside>
      </div>
    );
  }

  return (
    <main className="flex flex-1 flex-col gap-4 overflow-y-auto px-6 py-4" aria-label="Till">
      {header}
      {body}
    </main>
  );
}
