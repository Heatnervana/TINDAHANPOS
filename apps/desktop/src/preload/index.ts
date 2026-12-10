// Sandboxed preload (scaffold). Phase 2 (T023) adds the frozen pos.invoke/pos.on bridge with the
// command allow-list generated from packages/contracts.
import { contextBridge } from 'electron';
import type { PosBridge } from './api.d.ts';

const bridge: PosBridge = Object.freeze({
  build: Object.freeze({
    buildId: __TINDAHANPOS_BUILD__.buildId,
    version: __TINDAHANPOS_BUILD__.version,
  }),
});

contextBridge.exposeInMainWorld('pos', bridge);
