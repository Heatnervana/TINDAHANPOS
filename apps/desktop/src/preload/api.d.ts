// The renderer's view of the preload bridge. Phase 2 (T023) adds pos.invoke / pos.on.
export interface PosBridge {
  readonly build: Readonly<{ buildId: string; version: string }>;
}

declare global {
  interface Window {
    readonly pos: PosBridge;
  }
}
