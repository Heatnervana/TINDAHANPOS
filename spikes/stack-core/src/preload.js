'use strict';
// THROWAWAY SPIKE preload (sandboxed). Forwards the service MessagePort to the page; exposes a tiny API.
const { contextBridge, ipcRenderer } = require('electron');

ipcRenderer.on('service-port', (e, meta) => console.log('[preload] port', e.ports.length) || window.postMessage({ type: 'service-port', meta }, '*', e.ports));
ipcRenderer.on('service-down', (_e, info) => window.postMessage({ type: 'service-down', info }, '*'));

contextBridge.exposeInMainWorld('spike', {
  isRun: () => ipcRenderer.invoke('spike:is-run'),
  killService: () => ipcRenderer.invoke('spike:kill-service'),
  report: (r) => ipcRenderer.invoke('spike:report', r),
});
