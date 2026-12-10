'use strict';
// THROWAWAY SPIKE (SPK-01 packaged run + SPK-15 attacks) against release/win-unpacked.
// Usage: node tools/attack.js <outJson> <scratchDir>
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const net = require('net');

const root = path.join(__dirname, '..');
const appDir = process.env.SPIKE_APP_DIR || path.join(root, 'release', 'win-unpacked');
const exeName = 'TindahanPOS Spike.exe';
const [outJson, scratch] = process.argv.slice(2);
fs.mkdirSync(scratch, { recursive: true });
const dataDir = path.join(process.env.TEMP, 'tindahanpos spike data');

function run(exe, args, env, timeoutMs) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(exe, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { child.kill(); }, timeoutMs);
    child.on('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal, ms: Date.now() - t0, output: out.slice(-1500) }); });
  });
}

function portOpenDuring(port, ms) {
  return new Promise((resolve) => {
    const end = Date.now() + ms;
    const tryOnce = () => {
      const s = net.connect({ port, host: '127.0.0.1' });
      s.once('connect', () => { s.destroy(); resolve(true); });
      s.once('error', () => { s.destroy(); if (Date.now() < end) setTimeout(tryOnce, 200); else resolve(false); });
    };
    tryOnce();
  });
}

function copyApp(name) {
  const dest = path.join(scratch, name);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(appDir, dest, { recursive: true });
  return dest;
}

(async () => {
  const r = { appDir, startedAt: new Date().toISOString(), tests: {} };
  const exe = path.join(appDir, exeName);

  // 1. Packaged baseline: full checks (SPK-01 in main + utilityProcess, SPK-05 repeat, CSP).
  fs.rmSync(dataDir, { recursive: true, force: true });
  const baseOut = path.join(scratch, 'packaged-run.json');
  fs.rmSync(baseOut, { force: true });
  const base = await run(exe, ['--spike-run', `--spike-out=${baseOut}`], {}, 300000);
  r.tests.packagedBaseline = { ...base, resultFile: baseOut, wroteResults: fs.existsSync(baseOut) };

  // 2. ELECTRON_RUN_AS_NODE must not turn the exe into a Node runtime.
  const marker1 = path.join(scratch, 'runasnode-pwned.txt');
  fs.rmSync(marker1, { force: true });
  const ran = await run(exe, ['-e', `require('fs').writeFileSync(${JSON.stringify(marker1)}, 'x')`], { ELECTRON_RUN_AS_NODE: '1', SPIKE_AUTOEXIT: '1' }, 20000);
  r.tests.runAsNode = { ...ran, markerCreated: fs.existsSync(marker1), pass: !fs.existsSync(marker1) };

  // 3. NODE_OPTIONS --require must not run attacker code.
  const evil = path.join(scratch, 'evil.js');
  const marker2 = path.join(scratch, 'nodeoptions-pwned.txt');
  fs.rmSync(marker2, { force: true });
  fs.writeFileSync(evil, `require('fs').writeFileSync(${JSON.stringify(marker2)}, 'x');`);
  const no = await run(exe, [], { NODE_OPTIONS: `--require "${evil}"`, SPIKE_AUTOEXIT: '1' }, 20000);
  r.tests.nodeOptions = { ...no, markerCreated: fs.existsSync(marker2), pass: !fs.existsSync(marker2) };

  // 4. --inspect must not open a Node debugger port.
  const inspP = run(exe, ['--inspect=19229'], { SPIKE_AUTOEXIT: '1' }, 20000);
  const inspOpen = await portOpenDuring(19229, 5000);
  r.tests.inspect = { ...(await inspP), debuggerPortOpened: inspOpen, pass: !inspOpen };

  // 5. Chromium --remote-debugging-port (not covered by the Node fuse): the app must refuse to run.
  const rdpP = run(exe, ['--remote-debugging-port=19230'], { SPIKE_AUTOEXIT: '1' }, 20000);
  const rdpOpen = await portOpenDuring(19230, 4000);
  const rdp = await rdpP;
  r.tests.remoteDebugging = { ...rdp, portOpenedBriefly: rdpOpen, appRefused: rdp.code === 3, pass: rdp.code === 3, note: 'Chromium opens the port before app code runs; the app refuses and exits. Residual window = ms until exit.' };

  // 6. Tampered app.asar must not start.
  const t1 = copyApp('tampered-asar');
  const asarPath = path.join(t1, 'resources', 'app.asar');
  const buf = fs.readFileSync(asarPath);
  const needle = Buffer.from('THROWAWAY SPIKE (SPK-01');
  const at = buf.indexOf(needle);
  buf[at] = 'X'.charCodeAt(0);
  fs.writeFileSync(asarPath, buf);
  const tOut = path.join(scratch, 'tampered-asar-run.json');
  fs.rmSync(tOut, { force: true });
  const ta = await run(path.join(t1, exeName), ['--spike-run', `--spike-out=${tOut}`], {}, 30000);
  r.tests.tamperedAsar = { ...ta, byteChangedAt: at, wroteResults: fs.existsSync(tOut), pass: at >= 0 && !fs.existsSync(tOut) && ta.code !== 0 };

  // 7. Tampered unpacked .node (outside ASAR integrity) must be refused by the app's own hash check.
  const t2 = copyApp('tampered-node');
  const nodePath = path.join(t2, 'resources', 'app.asar.unpacked', 'node_modules', 'better-sqlite3', 'prebuilds', 'win32-x64.node');
  fs.appendFileSync(nodePath, Buffer.from('tamper'));
  const nOut = path.join(scratch, 'tampered-node-run.json');
  fs.rmSync(nOut, { force: true });
  const tn = await run(path.join(t2, exeName), ['--spike-run', `--spike-out=${nOut}`], {}, 30000);
  const tnRes = fs.existsSync(nOut) ? JSON.parse(fs.readFileSync(nOut, 'utf8')) : null;
  r.tests.tamperedNative = { ...tn, appErrors: tnRes && tnRes.errors, mainDbOpened: !!(tnRes && tnRes.checks.mainDb), pass: tn.code === 4 && !(tnRes && tnRes.checks.mainDb) };

  for (const d of ['tampered-asar', 'tampered-node']) fs.rmSync(path.join(scratch, d), { recursive: true, force: true });
  r.finishedAt = new Date().toISOString();
  fs.writeFileSync(outJson, JSON.stringify(r, null, 2));
  for (const [k, v] of Object.entries(r.tests)) console.log(k.padEnd(18), 'exit', String(v.code).padEnd(5), 'pass' in v ? (v.pass ? 'PASS' : 'FAIL') : '', `${v.ms} ms`);
})();
