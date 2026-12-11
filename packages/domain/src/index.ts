// @tindahanpos/domain: pure rules shared by the service and (later) the LAN host. No I/O, no Electron.
export { canonicalJson, type JsonValue } from './canonical.ts';
export { systemClock } from './system-clock.ts';
export { MANILA_OFFSET_MS, manilaBusinessDate, manilaBusinessTime, type Clock } from './time.ts';
export { createHeartbeat, type Heartbeat } from './heartbeat.ts';
export {
  can,
  APPROVAL_TTL_SEC,
  approvalSubject,
  OVERRIDABLE,
  OVERRIDE_RULES,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  secretIssue,
  secretKindOf,
  type Permission,
  type Role,
} from './permissions.ts';
export { exportFileName, TRAINING_FILE_PREFIX, type StoreKind } from './files.ts';
export {
  formatAmount,
  formatPeso,
  formatPesoRaw,
  formatQuantity,
  formatRate,
  isWhole,
  lineGross,
  mulDivRound,
  parsePeso,
  parseQuantity,
  percentOf,
  roundUpTo,
  seededRandom,
  vat,
  vatExclusive,
  type Centavos,
  type MilliUnits,
  type RateHundredths,
} from './money.ts';
export {
  expectedUnitPrice,
  LIMITS,
  mergeLines,
  priceSale,
  settlePayments,
  stockEffect,
  type CartLineInput,
  type LineUnit,
  type PaymentInput,
  type PricedLine,
  type PricedSale,
  type PricingProduct,
  type PricingSettings,
  type Refusal,
  type SellType,
  type Settlement,
  type TaxClass,
  type TaxStatus,
} from './sale-pricing.ts';
export { renderReceipt, wrap, type ReceiptCopy, type ReceiptSale } from './receipt.ts';
export { RECEIPT_DISCLAIMER, WORDING_DENYLIST, wordingViolations } from './receipt-wording.ts';
