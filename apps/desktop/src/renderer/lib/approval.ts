// The request hash an approval covers (US3): SHA-256 of domain approvalSubject, the same bytes the
// service hashes (packages/service/src/commands/override.ts approvalHash).
import { approvalSubject } from '@tindahanpos/domain';

export async function approvalHash(
  operation: string,
  payload: Record<string, unknown>,
): Promise<string> {
  const bytes = new TextEncoder().encode(approvalSubject(operation, payload));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
