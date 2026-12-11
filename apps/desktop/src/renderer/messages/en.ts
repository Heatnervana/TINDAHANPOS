// S1/T069a (FR-061): the plain-language text for every rejection code. Each message says what
// happened and what to do next. The service's `error.message` is developer text and is never shown.
// A new code in packages/contracts/src/errors.ts fails the typecheck here until it has a message.
import type { CommandError, ErrorCode } from '@tindahanpos/contracts';
import { formatPeso, manilaBusinessTime } from '@tindahanpos/domain';

export interface Message {
  /** What happened, as one or two plain sentences. */
  happened: string;
  /** What the person can do next. */
  next: string;
}

type Details = Readonly<Record<string, unknown>>;

const m = (happened: string, next: string): Message => ({ happened, next });

/** Field paths the service names in `details.field`, in words. Anything else stays unnamed. */
const FIELDS: Readonly<Record<string, string>> = {
  name: 'the name',
  username: 'the username',
  password: 'the password',
  pin: 'the PIN',
  price: 'the price',
  piecePrice: 'the piece price',
  openingStockMilli: 'the opening stock',
  barcodes: 'a barcode',
  addBarcodes: 'a barcode',
  removeBarcodes: 'the barcode to remove',
  printerName: 'the printer name',
  float: 'the opening cash',
  counted: 'the counted cash',
  scpwd: 'the senior or PWD details',
};

function fieldSubject(field: unknown): string | null {
  if (typeof field !== 'string') return null;
  if (field.startsWith('lines.')) return 'one of the items in the cart';
  if (field.startsWith('payments.')) return 'one of the payments';
  if (field.startsWith('scpwd.')) return FIELDS['scpwd']!;
  return FIELDS[field] ?? null;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function waitText(seconds: number): string {
  if (!(seconds > 0)) return 'Wait a moment, then try again.';
  return seconds > 60
    ? `Wait ${Math.ceil(seconds / 60)} minutes, then try again.`
    : `Wait ${seconds} seconds, then try again.`;
}

export const MESSAGES: { readonly [C in ErrorCode]: (details: Details) => Message } = {
  // Envelope and bus
  VALIDATION: (d) => {
    const subject = fieldSubject(d['field']);
    return subject
      ? m(`${capital(subject)} is not right.`, 'Check it and try again.')
      : m('Some of the details are not right.', 'Check them and try again.');
  },
  UNKNOWN_COMMAND: () =>
    m(
      'This screen and the store service do not match.',
      'Restart TindahanPOS. If it happens again, save a support file from Diagnostics.',
    ),
  OP_ID_CONFLICT: () =>
    m('The app mixed up two requests, so nothing was done.', 'Start the action again.'),
  STALE_VERSION: () =>
    m(
      'Someone else changed this while you were working on it.',
      'Reload it, check the changes, and try again.',
    ),
  PAYLOAD_TOO_LARGE: () =>
    m(
      'This request is too large for the store service.',
      'Make it smaller, for example fewer items at once, and try again.',
    ),
  NOT_ALLOWED_IN_MODE: () =>
    m(
      'This is not available while the app is in its current mode.',
      'Finish the steps on screen, or restart TindahanPOS, then try again.',
    ),
  PERMISSION_DENIED: () => m('Your role cannot do this.', 'Ask the owner.'),
  DISK_CRITICAL: () =>
    m('The disk is almost full, so nothing was saved.', 'Free some space, then try again.'),
  // The request may or may not have been carried out; retrying with the same request is safe.
  SERVICE_UNAVAILABLE: () =>
    m('The store service did not answer.', 'Try again: it will not be done twice.'),
  // The transaction rolled back.
  INTERNAL: () =>
    m(
      'Something went wrong in the store service. Nothing was saved.',
      'Try again. If it keeps happening, save a support file from Diagnostics.',
    ),
  // Setup and training
  ALREADY_SET_UP: () => m('This PC already has a store.', 'Restart the app to sign in to it.'),
  TRAINING_UNAVAILABLE: () =>
    m(
      'The training store is not available on this PC.',
      'Use the real store, or ask the owner to check Diagnostics.',
    ),
  NOT_TRAINING: () => m('That training store no longer exists.', 'Go back and pick another one.'),
  // Sessions
  NOT_SIGNED_IN: () => m('You are signed out.', 'Sign in again.'),
  SESSION_LOCKED: () => m('The screen is locked.', 'Unlock it first.'),
  SESSION_ENDED: () => m('You are signed out.', 'Sign in again.'),
  // Authentication and users
  BAD_CREDENTIALS: () => m('That PIN or password is not right.', 'Try again.'),
  LOCKED_OUT: (d) => m('Too many wrong tries.', waitText(Number(d['retryAfterSec'] ?? 0))),
  BAD_RECOVERY_CODE: () =>
    m('That recovery code does not work.', 'Check each character and try again.'),
  USERNAME_TAKEN: () => m('Someone already uses this username.', 'Pick another one.'),
  LAST_OWNER: () =>
    m('The store needs at least one active owner.', 'Make another person an owner first.'),
  // Overrides
  APPROVER_NOT_PERMITTED: () => m('This person cannot approve it.', 'Ask a manager or the owner.'),
  SELF_APPROVAL: () =>
    m('You cannot approve your own request.', 'Ask another manager or the owner.'),
  APPROVAL_INVALID: () => m('The approval does not match this change.', 'Ask again.'),
  APPROVAL_EXPIRED: () => m('The approval ran out (it lasts one minute).', 'Ask again.'),
  APPROVAL_USED: () => m('That approval was already used.', 'Ask again.'),
  // Files
  DEST_UNWRITABLE: () =>
    m(
      'TindahanPOS cannot write there.',
      'Check that the drive is plugged in, or choose another folder.',
    ),
  DEST_FULL: () =>
    m('There is not enough free space there.', 'Choose another place or free some space.'),
  VERIFY_FAILED: () =>
    m('The copy did not match the store, so it was removed.', 'Try again or choose another place.'),
  // S2 First Sale
  NOT_FOUND: () => m('That record was not found.', 'Refresh and try again.'),
  BARCODE_TAKEN: (d) => {
    const name = d['productName'];
    return m(
      `This barcode is already used${typeof name === 'string' ? ` by ${name}` : ''}.`,
      'Use another code or change that product first.',
    );
  },
  OPENING_STOCK_LOCKED: () =>
    m(
      'Opening stock can only be set before the product has any stock movement.',
      'Leave the opening stock as it is.',
    ),
  SHIFT_ALREADY_OPEN: (d) => {
    const name = d['name'];
    const at = d['openedUtc'];
    const since =
      typeof at === 'string' && Number.isFinite(Date.parse(at))
        ? ` since ${manilaBusinessTime(Date.parse(at)).slice(11, 16)}`
        : '';
    return m(
      `A shift is already open${typeof name === 'string' ? ` (${name}${since})` : ''}.`,
      'Close it first.',
    );
  },
  SHIFT_CLOSED: () => m('This shift is already closed.', 'Refresh to see the current shift.'),
  NO_OPEN_SHIFT: () => m('There is no open shift.', 'Open a shift first, then complete the sale.'),
  SHIFT_NOT_YOURS: () =>
    m('This shift belongs to someone else.', 'They must close it before you can sell.'),
  SHIFT_CHANGED: () =>
    m(
      'The shift changed while you were selling.',
      'Check the shift, then complete the sale again.',
    ),
  PRICE_CHANGED: () =>
    m(
      'A price changed while you were selling. The cart now shows the new prices.',
      'Check the total and complete the sale again.',
    ),
  PRODUCT_INACTIVE: () =>
    m('A product in the cart was turned off.', 'Remove it, then complete the sale again.'),
  TOTAL_CHANGED: (d) => {
    const net = d['net'];
    return m(
      `The total changed${Number.isSafeInteger(net) ? ` to ${formatPeso(net as number)}` : ''} because a setting or a product changed.`,
      'Check it with the customer and complete the sale again.',
    );
  },
  PAYMENT_SHORT: () =>
    m('The payment is less than the total.', 'Enter more cash or another payment.'),
  PRINT_NOT_RETRYABLE: () =>
    m('This receipt cannot be printed again as an original.', 'Use Reprint instead.'),
};

export function messageFor(error: CommandError): Message {
  const build = MESSAGES[error.code] as ((d: Details) => Message) | undefined;
  // A code from a newer service than this window: still say something a person can act on.
  if (!build)
    return m(
      'Something went wrong.',
      'Try again. If it keeps happening, save a support file from Diagnostics.',
    );
  return build(error.details ?? {});
}

/** The full sentence for a rejection: what happened, then what to do. */
export function errorText(error: CommandError): string {
  const { happened, next } = messageFor(error);
  return `${happened} ${next}`;
}
