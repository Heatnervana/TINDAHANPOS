// zod schemas for every command in contracts/commands.md (task T015). Payloads are strict: unknown
// fields are refused. Validation rules follow data-model.md "Validation summary".
import { z } from 'zod';
import { COMMAND_KINDS, type CommandKind, type CommandType } from './command-types.ts';
import { AUDIT_EVENT_CODES } from './events.ts';
import { UUIDV7_RE } from './ids.ts';
import { salesPayloads, salesResults } from './sales.ts';

// ---------- primitives ----------
export const uuidV7 = z.string().regex(UUIDV7_RE, 'Expected a UUIDv7');
export const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,32}$/, '3–32 characters: letters, digits, dot, dash or underscore');
export const displayName = z
  .string()
  .trim()
  .min(1, 'Enter a name')
  .max(60, 'At most 60 characters');
export const password = z
  .string()
  .min(8, 'At least 8 characters')
  .max(128, 'At most 128 characters');
export const pin = z.string().regex(/^\d{4,6}$/, '4–6 digits');
/** A secret typed at sign-in or approval; its rule (PIN or password) depends on the account. */
export const secret = z.string().min(1).max(128);
export const role = z.enum(['owner', 'manager', 'cashier']);
export const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
export const isoUtc = z.iso.datetime();
export const auditEvent = z.enum(AUDIT_EVENT_CODES);
export const filePath = z.string().min(1).max(260);

export const business = z.strictObject({
  name: z.string().trim().min(1).max(120),
  tradeName: z.string().trim().max(120).optional(),
  address: z.string().trim().min(1).max(300),
  tin: z.string().trim().max(20).optional(), // format validated in S2 after fiscal review
  branchCode: z
    .string()
    .regex(/^\d{5}$/, '5 digits')
    .optional(),
  rdoCode: z.string().trim().max(10).optional(),
});
export const register = z.strictObject({
  name: z.string().trim().min(1).max(40),
  number: z.number().int().min(1).max(99),
});

const empty = z.strictObject({});
const sameAsUsername = (u: string, p: string) => p.trim().toLowerCase() === u.trim().toLowerCase();

// ---------- payloads ----------
const auditFilter = z.strictObject({
  from: isoUtc.optional(),
  to: isoUtc.optional(),
  userId: uuidV7.optional(),
  events: z.array(auditEvent).max(AUDIT_EVENT_CODES.length).optional(),
});

const payloads = {
  'app.status': empty,
  'setup.createStore': z
    .strictObject({
      business: business.pick({ name: true, address: true, tin: true }).strict(),
      register,
      owner: z.strictObject({ displayName, username, password }),
    })
    .refine((v) => !sameAsUsername(v.owner.username, v.owner.password), {
      message: 'The password must not be the username',
      path: ['owner', 'password'],
    }),
  'setup.openTraining': empty,
  'training.reset': z.strictObject({ storeId: uuidV7 }),
  'auth.listUsers': empty,
  'auth.signIn': z.strictObject({ userId: uuidV7, secret }),
  'auth.lock': empty,
  'auth.unlock': z.strictObject({ userId: uuidV7, secret }),
  'auth.signOut': empty,
  'auth.changeOwnSecret': z.strictObject({ current: secret, next: secret }),
  'auth.recoverOwner': z.strictObject({
    recoveryCode: z.string().trim().min(1).max(64),
    newPassword: password,
  }),
  'user.create': z.strictObject({ displayName, username, role, secret }).superRefine((v, ctx) => {
    if (v.role === 'cashier' && !pin.safeParse(v.secret).success) {
      ctx.addIssue({ code: 'custom', message: 'Cashiers use a 4–6 digit PIN', path: ['secret'] });
    }
    if (v.role !== 'cashier' && !password.safeParse(v.secret).success) {
      ctx.addIssue({
        code: 'custom',
        message: 'Owners and managers use a password of at least 8 characters',
        path: ['secret'],
      });
    }
    if (v.role !== 'cashier' && sameAsUsername(v.username, v.secret)) {
      ctx.addIssue({
        code: 'custom',
        message: 'The password must not be the username',
        path: ['secret'],
      });
    }
  }),
  'user.update': z
    .strictObject({ userId: uuidV7, displayName: displayName.optional(), role: role.optional() })
    .refine((v) => v.displayName !== undefined || v.role !== undefined, {
      message: 'Nothing to change',
    }),
  'user.setActive': z.strictObject({ userId: uuidV7, active: z.boolean() }),
  'user.resetSecret': z.strictObject({ userId: uuidV7, newSecret: secret }),
  'override.request': z.strictObject({
    operation: z.enum(Object.keys(COMMAND_KINDS) as [CommandType, ...CommandType[]]),
    target: z.string().min(1).max(100),
    requestHash: sha256Hex,
    approver: z.strictObject({ userId: uuidV7, secret }),
    reason: z.string().trim().min(3, 'At least 3 characters').max(200),
  }),
  'settings.update': z
    .strictObject({
      business: business.optional(),
      register: register.optional(),
      idleLockMinutes: z.number().int().min(1).max(30).optional(),
      approvalId: uuidV7.optional(),
    })
    .refine(
      (v) =>
        v.business !== undefined || v.register !== undefined || v.idleLockMinutes !== undefined,
      {
        message: 'Nothing to change',
      },
    ),
  'audit.query': auditFilter.extend({
    page: z.number().int().min(0),
    approvalId: uuidV7.optional(),
  }),
  'audit.people': empty,
  'audit.export': z.strictObject({ filter: auditFilter, destinationPath: filePath }),
  'audit.verifyChain': empty,
  'backup.now': z.strictObject({ destinationDir: filePath }),
  'diag.summary': empty,
  'diag.exportBundle': z.strictObject({ destinationDir: filePath }),
  'training.delete': z.strictObject({ storeId: uuidV7 }),
  'auth.reissueRecoveryCode': z.strictObject({ password: secret }),
  'session.touch': empty,
  'override.cancel': z.strictObject({
    operation: z.string().min(1).max(64),
    target: z.string().min(1).max(100),
  }),
  'op.status': z.strictObject({ opId: uuidV7 }),
  'settings.get': empty,
  'user.list': empty,
  ...salesPayloads,
} satisfies Record<CommandType, z.ZodType>;

// ---------- results ----------
export const appMode = z.enum([
  'starting',
  'noStore',
  'ready',
  'training',
  'recovery',
  'refused',
  'upgradeFailed',
]);

/**
 * Why no store is open (recovery, refused, upgradeFailed; spec US6). `startFailed`: the app could not
 * start the store (an app fault); after a finished upgrade it carries the versions and the snapshot.
 */
export const startProblem = z.strictObject({
  reason: z.enum([
    'storeMissing',
    'configUnreadable',
    'busy',
    'diskFull',
    'unwritable',
    'unreadable',
    'integrity',
    'checksum',
    'newerSchema',
    'storeMismatch',
    'diskSpace',
    'snapshot',
    'migration',
    'startFailed',
  ]),
  storeFile: z.string().optional(),
  snapshotPath: z.string().optional(),
  freeBytesNeeded: z.number().int().nonnegative().optional(),
  fromVersion: z.number().int().optional(),
  toVersion: z.number().int().optional(),
});
export const diskState = z.enum(['ok', 'warning', 'critical']);
const permissions = z.array(z.string());
const sessionInfo = z.strictObject({
  token: z.string(),
  userId: uuidV7,
  role,
  expiresIdleMinutes: z.number().int(),
});
const userSummary = z.strictObject({
  userId: uuidV7,
  displayName: z.string(),
  role,
  secretKind: z.enum(['password', 'pin']),
});
const replayedSecret = z.strictObject({
  replayed: z.literal(true),
  recoveryCodeShown: z.literal(true),
});
const replayedSession = z.strictObject({ replayed: z.literal(true) });
const auditEntry = z.strictObject({
  seq: z.number().int(),
  atUtc: z.string(),
  businessTime: z.string(),
  clockAnomaly: z.boolean(),
  actorUserId: z.string().nullable(),
  /** The user's display name now (null for system events or an unknown id). */
  actorName: z.string().nullable(),
  approverUserId: z.string().nullable(),
  approverName: z.string().nullable(),
  event: auditEvent,
  target: z.string().nullable(),
  reason: z.string().nullable(),
  result: z.enum(['ok', 'denied', 'failed', 'cancelled']),
  detail: z.record(z.string(), z.unknown()),
});
const done = z.strictObject({});

const results = {
  'app.status': z.strictObject({
    mode: appMode,
    store: z
      .strictObject({
        storeId: z.string(),
        kind: z.enum(['real', 'training']),
        businessName: z.string(),
      })
      .optional(),
    appVersion: z.string(),
    schemaVersion: z.number().int().nullable(),
    diskState,
    problem: startProblem.optional(),
    /** The audit history failed its integrity check in this run (AC-403): warn the owner. */
    auditIntegrity: z.strictObject({ firstBadSeq: z.number().int() }).optional(),
  }),
  'setup.createStore': z.union([
    z.strictObject({ storeId: uuidV7, recoveryCode: z.string() }),
    replayedSecret,
  ]),
  'setup.openTraining': z.strictObject({
    storeId: uuidV7,
    demoAccounts: z.array(userSummary.extend({ demoSecret: z.string() })),
  }),
  'training.reset': done,
  'auth.listUsers': z.array(userSummary),
  'auth.signIn': z.union([
    z.strictObject({ session: sessionInfo, user: userSummary, permissions }),
    replayedSession,
  ]),
  'auth.lock': done,
  'auth.unlock': z.union([z.strictObject({ session: sessionInfo }), replayedSession]),
  'auth.signOut': done,
  'auth.changeOwnSecret': done,
  'auth.recoverOwner': z.union([z.strictObject({ newRecoveryCode: z.string() }), replayedSecret]),
  'user.create': z.strictObject({ userId: uuidV7 }),
  'user.update': done,
  'user.setActive': done,
  'user.resetSecret': done,
  'override.request': z.strictObject({ approvalId: uuidV7, expiresUtc: z.string() }),
  'settings.update': done,
  'audit.query': z.strictObject({
    entries: z.array(auditEntry),
    nextPage: z.number().int().optional(),
  }),
  'audit.people': z.array(
    z.strictObject({ userId: uuidV7, displayName: z.string(), role, active: z.boolean() }),
  ),
  'audit.export': z.strictObject({ path: z.string(), count: z.number().int() }),
  'audit.verifyChain': z.strictObject({
    ok: z.boolean(),
    firstBadSeq: z.number().int().optional(),
  }),
  'backup.now': z.strictObject({
    path: z.string(),
    sizeBytes: z.number().int(),
    verified: z.literal(true),
  }),
  'diag.summary': z.strictObject({
    appVersion: z.string(),
    buildId: z.string(),
    schemaVersion: z.number().int().nullable(),
    storeId: z.string().nullable(),
    dataLocation: z.string(),
    freeBytes: z.number().int(),
    lastIntegrityCheckUtc: z.string().nullable(),
    lastBackupUtc: z.string().nullable(),
  }),
  'diag.exportBundle': z.strictObject({ path: z.string() }),
  'training.delete': done,
  'auth.reissueRecoveryCode': z.union([
    z.strictObject({ recoveryCode: z.string() }),
    replayedSecret,
  ]),
  'session.touch': done,
  'override.cancel': done,
  'op.status': z.union([
    z.strictObject({ known: z.literal(false) }),
    z.strictObject({ known: z.literal(true), response: z.unknown() }),
  ]),
  'settings.get': z.strictObject({
    business: z.strictObject({
      name: z.string(),
      tradeName: z.string().nullable(),
      address: z.string(),
      tin: z.string().nullable(),
      branchCode: z.string().nullable(),
      rdoCode: z.string().nullable(),
    }),
    register: z.strictObject({ name: z.string(), number: z.number().int() }),
    idleLockMinutes: z.number().int(),
  }),
  'user.list': z.array(userSummary.extend({ username: z.string(), active: z.boolean() })),
  ...salesResults,
} satisfies Record<CommandType, z.ZodType>;

export interface CommandSpec<P extends z.ZodType = z.ZodType, R extends z.ZodType = z.ZodType> {
  kind: CommandKind;
  payload: P;
  result: R;
}

type Specs = { [T in CommandType]: CommandSpec<(typeof payloads)[T], (typeof results)[T]> };

export const COMMANDS: Specs = Object.fromEntries(
  (Object.keys(COMMAND_KINDS) as CommandType[]).map((t) => [
    t,
    { kind: COMMAND_KINDS[t], payload: payloads[t], result: results[t] },
  ]),
) as Specs;

export type PayloadOf<T extends CommandType> = z.input<(typeof payloads)[T]>;
export type ParsedPayloadOf<T extends CommandType> = z.output<(typeof payloads)[T]>;
export type ResultOf<T extends CommandType> = z.output<(typeof results)[T]>;
