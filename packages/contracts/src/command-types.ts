// The command allow-list (contracts/commands.md). Kept free of zod so the sandboxed preload can
// import it cheaply. W = write (opId required, idempotent); R = read; R* = read, not audited.
export const COMMAND_KINDS = {
  'app.status': 'R',
  'setup.createStore': 'W',
  'setup.openTraining': 'W',
  'training.reset': 'W',
  'auth.listUsers': 'R',
  'auth.signIn': 'W',
  'auth.lock': 'W',
  'auth.unlock': 'W',
  'auth.signOut': 'W',
  'auth.changeOwnSecret': 'W',
  'auth.recoverOwner': 'W',
  'user.create': 'W',
  'user.update': 'W',
  'user.setActive': 'W',
  'user.resetSecret': 'W',
  'override.request': 'W',
  'settings.update': 'W',
  'audit.query': 'R',
  'audit.people': 'R',
  'audit.export': 'W',
  'audit.verifyChain': 'W',
  'backup.now': 'W',
  'diag.summary': 'R',
  'diag.exportBundle': 'W',
  'training.delete': 'W',
  'auth.reissueRecoveryCode': 'W',
  'session.touch': 'R*',
  'override.cancel': 'W',
  'op.status': 'R',
  'settings.get': 'R',
  'user.list': 'R',
  // S2 First Sale (specs/002-first-sale/contracts/commands.md)
  'product.create': 'W',
  'product.update': 'W',
  'product.list': 'R',
  'product.lookup': 'R',
  'shift.current': 'R',
  'shift.open': 'W',
  'shift.close': 'W',
  'sale.complete': 'W',
  'sale.pendingResult': 'R',
  'sale.ackResult': 'W',
  'sale.get': 'R',
  'sale.list': 'R',
  'receipt.preview': 'R',
  'print.retry': 'W',
  'receipt.reprint': 'W',
  'print.jobs': 'R',
  'day.summary': 'R',
  'sales.getSettings': 'R',
  'sales.updateSettings': 'W',
} as const satisfies Record<string, CommandKind>;

export type CommandKind = 'W' | 'R' | 'R*';
export type CommandType = keyof typeof COMMAND_KINDS;
export const COMMAND_TYPES = Object.freeze(Object.keys(COMMAND_KINDS)) as readonly CommandType[];

export function isCommandType(value: unknown): value is CommandType {
  return typeof value === 'string' && Object.hasOwn(COMMAND_KINDS, value);
}

/** Largest accepted serialized request (main-process cap, T022). */
export const MAX_REQUEST_BYTES = 64 * 1024;
