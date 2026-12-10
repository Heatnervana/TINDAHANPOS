// Payload fields that carry a secret (passwords, PINs, recovery codes). They are never hashed into
// operation_result.request_hash, logged or stored (contracts/commands.md § redaction). A contract
// test walks every payload schema and fails if a secret-looking field is missing here.
import type { CommandType } from './command-types.ts';

export const SECRET_PATHS: Partial<Record<CommandType, readonly (readonly string[])[]>> = {
  'setup.createStore': [['owner', 'password']],
  'auth.signIn': [['secret']],
  'auth.unlock': [['secret']],
  'auth.changeOwnSecret': [['current'], ['next']],
  'auth.recoverOwner': [['newPassword'], ['recoveryCode']],
  'user.create': [['secret']],
  'user.resetSecret': [['newSecret']],
  'override.request': [['approver', 'secret']],
  'auth.reissueRecoveryCode': [['password']],
};

const MASK = '<secret>';

/** A copy of `payload` with every declared secret field replaced by a fixed marker. */
export function maskSecrets(type: string, payload: unknown): unknown {
  const paths = SECRET_PATHS[type as CommandType];
  if (!paths || typeof payload !== 'object' || payload === null) return payload;
  const copy = structuredClone(payload) as Record<string, unknown>;
  for (const p of paths) {
    let node: Record<string, unknown> | undefined = copy;
    for (const key of p.slice(0, -1)) {
      const next: unknown = node?.[key];
      node =
        typeof next === 'object' && next !== null ? (next as Record<string, unknown>) : undefined;
    }
    const last = p[p.length - 1];
    if (node && last !== undefined && Object.hasOwn(node, last)) node[last] = MASK;
  }
  return copy;
}
