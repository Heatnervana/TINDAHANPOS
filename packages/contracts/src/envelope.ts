// Command envelope (architecture §4). The same envelope will travel over the LAN later.
import { z } from 'zod';
import { COMMAND_KINDS, isCommandType, type CommandKind } from './command-types.ts';
import type { CommandError } from './errors.ts';
import { UUIDV7_RE } from './ids.ts';

export interface RequestEnvelope {
  opId?: string;
  type: string;
  v: 1;
  session?: string;
  payload: unknown;
}

export type ResponseEnvelope =
  | { opId?: string; status: 'ok'; result: unknown }
  | { opId?: string; status: 'rejected' | 'error'; error: CommandError };

const base = z.strictObject({
  opId: z.string().regex(UUIDV7_RE, 'opId must be a UUIDv7').optional(),
  type: z.string().min(1).max(64),
  v: z.literal(1),
  session: z.string().min(1).max(128).optional(),
  payload: z.unknown().optional(),
});

export type ParseResult =
  | { ok: true; request: RequestEnvelope; kind: CommandKind }
  | { ok: false; opId?: string; error: CommandError };

function reject(code: CommandError['code'], message: string, opId?: string): ParseResult {
  return { ok: false, ...(opId ? { opId } : {}), error: { code, message, retryable: false } };
}

/** Summarize zod issues by path only. Values are never echoed (they may hold secrets). */
export function describeIssues(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
}

/** Validates the envelope shape and opId rules for a command whose kind is known. */
export function parseEnvelope(
  raw: unknown,
  kindOf: (type: string) => CommandKind | undefined,
): ParseResult {
  const parsed = base.safeParse(raw);
  if (!parsed.success) {
    const opId =
      typeof raw === 'object' &&
      raw !== null &&
      'opId' in raw &&
      typeof raw.opId === 'string' &&
      UUIDV7_RE.test(raw.opId)
        ? raw.opId
        : undefined;
    return reject('VALIDATION', `Bad envelope: ${describeIssues(parsed.error)}`, opId);
  }
  const { opId, type, session, payload } = parsed.data;
  const kind = kindOf(type);
  if (!kind) return reject('UNKNOWN_COMMAND', `Unknown command ${type}`, opId);
  if (kind === 'W' && !opId)
    return reject('VALIDATION', `${type} is a write command and needs an opId`);
  if (kind !== 'W' && opId)
    return reject('VALIDATION', `${type} is a query and takes no opId`, opId);
  const request: RequestEnvelope = { type, v: 1, payload: payload ?? {} };
  if (opId) request.opId = opId;
  if (session) request.session = session;
  return { ok: true, request, kind };
}

/** Envelope check against the published command list (used by main and the preload allow-list). */
export function parseRequest(raw: unknown): ParseResult {
  return parseEnvelope(raw, (t) => (isCommandType(t) ? COMMAND_KINDS[t] : undefined));
}
