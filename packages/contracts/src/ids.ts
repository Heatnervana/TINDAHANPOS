// UUIDv7 ids (data-model.md). Clients create a command's opId once per user intent.
export const UUIDV7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isUuidV7(value: unknown): value is string {
  return typeof value === 'string' && UUIDV7_RE.test(value);
}

let lastMs = -1;
let counter = 0;
/** Beyond this, a backward step is a clock correction: follow the clock instead of pinning the time. */
const MAX_BACKWARD_MS = 5 * 60 * 1000;

/** RFC 9562 UUIDv7 with a 12-bit counter, so ids made in the same millisecond still sort in order. */
export function newUuidV7(nowMs: number = Date.now()): string {
  const rnd = new Uint8Array(16);
  globalThis.crypto.getRandomValues(rnd);
  let ms = Math.floor(nowMs);
  if (lastMs - ms > MAX_BACKWARD_MS) lastMs = -1; // ordering across a corrected clock is the audit chain's job (R-11)
  if (ms <= lastMs) {
    counter = (counter + 1) & 0xfff;
    if (counter === 0) lastMs += 1;
    ms = lastMs;
  } else {
    lastMs = ms;
    counter = ((rnd[6] ?? 0) << 3) & 0x7ff; // random start in the lower half leaves room to count up
  }
  const b = new Uint8Array(16);
  for (let i = 0; i < 6; i++) b[i] = Math.floor(ms / 2 ** (8 * (5 - i))) & 0xff;
  b[6] = 0x70 | (counter >> 8);
  b[7] = counter & 0xff;
  b[8] = 0x80 | ((rnd[8] ?? 0) & 0x3f);
  for (let i = 9; i < 16; i++) b[i] = rnd[i] ?? 0;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
