// Reads setup.createStore's answer. A replay (the same opId answered again, for example after the
// service restarted before its reply arrived) carries no recovery code: it was shown only once
// (contracts/commands.md § redaction). The owner gets a new code after signing in.
export type CreatedOutcome = { kind: 'created'; recoveryCode: string } | { kind: 'alreadyCreated' };

export function readCreated(result: unknown): CreatedOutcome {
  const code = (result as { recoveryCode?: unknown } | null)?.recoveryCode;
  return typeof code === 'string' && code.length > 0
    ? { kind: 'created', recoveryCode: code }
    : { kind: 'alreadyCreated' };
}
