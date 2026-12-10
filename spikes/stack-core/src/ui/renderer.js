'use strict';
// THROWAWAY SPIKE renderer: measures scan latency under load, service restart, CSP and isolation.
const statusEl = document.getElementById('status');
const logEl = document.getElementById('log');
const log = (s) => { logEl.textContent += s + '\n'; console.log('[spike] ' + s); };

const violations = [];
document.addEventListener('securitypolicyviolation', (e) => violations.push({ directive: e.violatedDirective, blocked: e.blockedURI }));

let port = null;
let nextId = 1;
const pending = new Map();
let portWaiters = [];
const events = [];

window.addEventListener('message', (e) => {
  if (e.source !== window || !e.data) return;
  if (e.data.type === 'service-port') {
    port = e.ports[0];
    port.onmessage = ({ data }) => { const p = pending.get(data.id); if (p) { pending.delete(data.id); data.ok ? p.resolve(data.result) : p.reject(new Error(data.error)); } };
    statusEl.textContent = 'connected';
    events.push({ t: performance.now(), ev: 'connected', generation: e.data.meta.generation });
    portWaiters.forEach((r) => r()); portWaiters = [];
  } else if (e.data.type === 'service-down') {
    port = null;
    statusEl.textContent = 'Reconnecting to the store service…';
    events.push({ t: performance.now(), ev: 'down', uiText: statusEl.textContent });
    for (const [, p] of pending) p.reject(new Error('service down'));
    pending.clear();
  }
});

const waitPort = () => (port ? Promise.resolve() : new Promise((r) => portWaiters.push(r)));
const call = async (msg) => { await waitPort(); return new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); port.postMessage({ ...msg, id }); }); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] * 10) / 10 : null; };
const summary = (arr) => ({ n: arr.length, p50: pct(arr, 50), p95: pct(arr, 95), max: pct(arr, 100) });

async function scans(seconds, perSecond) {
  const lat = [];
  const total = seconds * perSecond;
  const inflight = [];
  for (let i = 0; i < total; i++) {
    const barcode = String(4800000000000 + 1 + ((i * 37) % 2000));
    const t0 = performance.now();
    inflight.push(call({ type: 'scan', barcode }).then((r) => { if (!r.found) throw new Error('scan miss'); lat.push(performance.now() - t0); }));
    await sleep(1000 / perSecond);
  }
  await Promise.all(inflight);
  return lat;
}

function frameMonitor() {
  let last = performance.now(); let maxGap = 0; let gapsOver50 = 0; let frames = 0; let on = true;
  const tick = (t) => { const g = t - last; last = t; frames++; if (g > maxGap) maxGap = g; if (g > 50) gapsOver50++; if (on) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  return () => { on = false; return { frames, maxGapMs: Math.round(maxGap), gapsOver50ms: gapsOver50 }; };
}

async function underLoad(mode, seconds, backupInWorker = false) {
  let active = true; const reports = []; const backups = [];
  const loop = (async () => { while (active) { const [r, b] = await Promise.all([call({ type: 'report', mode }), call({ type: 'backup', inWorker: backupInWorker })]); reports.push(r); backups.push(b); } })();
  const stopFrames = frameMonitor();
  const lat = await scans(seconds, 5);
  active = false; await loop;
  return { mode, backupInWorker, scanLatencyMs: summary(lat), frames: stopFrames(), reports: { n: reports.length, rows: reports[0] && reports[0].rows, msP50: pct(reports.map((r) => r.ms), 50), where: reports[0] && reports[0].where }, backups: { n: backups.length, bytes: backups[0] && backups[0].bytes, msP50: pct(backups.map((b) => b.ms), 50), integrity: [...new Set(backups.map((b) => b.integrity))] } };
}

async function crashRestart() {
  const opId = '0193f9a0-0000-7000-8000-' + String(Date.now()).padStart(12, '0').slice(-12);
  const first = await call({ type: 'write', opId, note: 'before crash' });
  const before = await call({ type: 'counts' });
  const t0 = performance.now();
  const killedPid = await window.spike.killService();
  const evStart = events.length;
  const scanDuringOutage = call({ type: 'scan', barcode: '4800000000001' }).then(() => 'answered', (e) => 'rejected: ' + e.message);
  while (!events.slice(evStart).some((e) => e.ev === 'connected')) await sleep(10);
  const downEv = events.slice(evStart).find((e) => e.ev === 'down');
  const upEv = events.slice(evStart).find((e) => e.ev === 'connected');
  const after = await call({ type: 'counts' });
  const replay = await call({ type: 'write', opId, note: 'retry after restart' });
  const afterReplay = await call({ type: 'counts' });
  const native = await call({ type: 'native' });
  return {
    killedPid, newPid: native.pid, msToDownEvent: downEv ? Math.round(downEv.t - t0) : null, msToReconnected: Math.round(upEv.t - t0),
    uiTextWhileDown: downEv && downEv.uiText, inflightScanDuringOutage: await scanDuringOutage,
    first, before, after, replay, afterReplay,
    committedDataIntact: after.writes === before.writes && after.results === before.results,
    replayDidNotDuplicate: replay.replayed === true && replay.writeId === first.writeId && afterReplay.writes === before.writes,
  };
}

async function securityProbes() {
  const normalViolations = violations.length;
  const probes = {};
  const s = document.createElement('script'); s.textContent = 'window.__inlineRan = true'; document.body.appendChild(s);
  probes.inlineScriptRan = window.__inlineRan === true;
  try { eval('1+1'); probes.evalAllowed = true; } catch { probes.evalAllowed = false; }
  try { await fetch('https://example.com/'); probes.remoteFetch = 'succeeded'; } catch (e) { probes.remoteFetch = 'blocked: ' + e.name; }
  probes.remoteImage = await new Promise((r) => { const i = new Image(); i.onload = () => r('loaded'); i.onerror = () => r('blocked'); i.src = 'https://example.com/x.png'; setTimeout(() => r('timeout'), 3000); });
  probes.windowOpen = window.open('https://example.com/') === null ? 'denied' : 'opened';
  await sleep(300);
  probes.nodeInRenderer = { require: typeof require, process: typeof process, module: typeof module };
  probes.exposedApi = Object.keys(window.spike);
  return { normalUseViolations: normalViolations, probes, violationsFromProbes: violations.slice(normalViolations) };
}

(async () => {
  log('boot'); const run = await window.spike.isRun(); log('run=' + run);
  await waitPort();
  if (!run) { log('Interactive mode. Start with --spike-run to execute the checks.'); return; }
  const r = { t0: new Date().toISOString() };
  try {
    log('native…'); r.serviceNative = await call({ type: 'native' });
    log('seed…'); r.seed = await call({ type: 'seed', lines: 100000 });
    log('idle scans…'); r.idleScanLatencyMs = summary(await scans(10, 5));
    log('load (worker report + backup)…'); r.loadWorker = await underLoad('worker', 15);
    log('load (worker report + worker backup)…'); r.loadAllWorkers = await underLoad('worker', 15, true);
    log('load (inline report + backup, comparison)…'); r.loadInline = await underLoad('inline', 10);
    log('crash/restart…'); r.crashRestart = await crashRestart();
    log('security probes…'); r.security = await securityProbes();
  } catch (e) { r.error = String(e && e.stack); }
  log('done'); await window.spike.report(r);
})();
