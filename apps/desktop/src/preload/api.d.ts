// The renderer's view of the preload bridge (task T023).
import type { RequestEnvelope, ResponseEnvelope, ServiceEventType } from '@tindahanpos/contracts';

export interface PosBridge {
  readonly build: Readonly<{ buildId: string; version: string }>;
  /** Sends one command envelope to the core service. Never throws: failures come back as responses. */
  invoke(request: RequestEnvelope): Promise<ResponseEnvelope>;
  /** Subscribes to a service event. Returns the unsubscribe function. */
  on(type: ServiceEventType, listener: (data: Record<string, unknown>) => void): () => void;
}

declare global {
  interface Window {
    readonly pos: PosBridge;
  }
}
