// Stable rejection and error codes (architecture §4, contracts/commands.md). Never rename a code.
// Add a code together with the test that needs it.
export const ERROR_CODES = [
  // Envelope and bus
  'VALIDATION',
  'UNKNOWN_COMMAND',
  'OP_ID_CONFLICT',
  'STALE_VERSION',
  'PAYLOAD_TOO_LARGE',
  'NOT_ALLOWED_IN_MODE',
  'PERMISSION_DENIED',
  'DISK_CRITICAL',
  'SERVICE_UNAVAILABLE',
  'INTERNAL',
  // Setup and training
  'ALREADY_SET_UP',
  'TRAINING_UNAVAILABLE',
  'NOT_TRAINING',
  // Sessions (all retryable: sign in or unlock, then send the same request again)
  'NOT_SIGNED_IN',
  'SESSION_LOCKED',
  'SESSION_ENDED',
  // Authentication and users
  'BAD_CREDENTIALS',
  'LOCKED_OUT',
  'BAD_RECOVERY_CODE',
  'USERNAME_TAKEN',
  'LAST_OWNER',
  // Overrides
  'APPROVER_NOT_PERMITTED',
  'SELF_APPROVAL',
  'APPROVAL_INVALID',
  'APPROVAL_EXPIRED',
  'APPROVAL_USED',
  // Files
  'DEST_UNWRITABLE',
  'DEST_FULL',
  'VERIFY_FAILED',
  // S2 First Sale (specs/002-first-sale/contracts/commands.md)
  'NOT_FOUND',
  'BARCODE_TAKEN',
  'OPENING_STOCK_LOCKED',
  'SHIFT_ALREADY_OPEN',
  'SHIFT_CLOSED',
  'NO_OPEN_SHIFT',
  'SHIFT_NOT_YOURS',
  'SHIFT_CHANGED',
  'PRICE_CHANGED',
  'PRODUCT_INACTIVE',
  'TOTAL_CHANGED',
  'PAYMENT_SHORT',
  'PRINT_NOT_RETRYABLE',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface CommandError {
  code: ErrorCode;
  /** Developer-facing; the renderer maps `code` to plain-language text (FR-061, T069a). */
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}
