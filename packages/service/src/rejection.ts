import type { CommandError, ErrorCode } from '@tindahanpos/contracts';

/** An expected refusal (validation, permission, disk). The bus turns it into `status: 'rejected'`. */
export class Rejection extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly details: Record<string, unknown> | undefined;
  /** Commit what the handler wrote before refusing (audit entries, failed-attempt counters). */
  readonly keepEffects: boolean;

  constructor(
    code: ErrorCode,
    message: string,
    options: { retryable?: boolean; details?: Record<string, unknown>; keepEffects?: boolean } = {},
  ) {
    super(message);
    this.name = 'Rejection';
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
    this.keepEffects = options.keepEffects ?? false;
  }

  toError(): CommandError {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      ...(this.details ? { details: this.details } : {}),
    };
  }
}
