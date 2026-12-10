'use strict';
// THROWAWAY SPIKE (SPK-01, SPK-05, SPK-15). Not production code; never merged into apps/ or packages/.
const { app, BrowserWindow, utilityProcess, MessageChannelMain, ipcMain, session, protocol } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const argv = process.argv;
const RUN = argv.includes('--spike-run');
const outArg = argv.find((a) => a.startsWith('--spike-out='));
const OUT = outArg ? outArg.slice('--spike-out='.length) : null;
const results = {
  spike: 'stack-core', startedAt: new Date().toISOString(), packaged: app.isPackaged,
  execPath: process.execPath, versions: { electron: process.versions.electron, node: process.versions.node, chrome: process.versions.chrome, napi: process.versions.napi },
  argv: argv.slice(1), checks: {}, errors: [],
};

function writeResults() { if (OUT) fs.writeFileSync(OUT, JSON.stringify(results, null, 2)); }
function finish(code) {
  results.finishedAt = new Date().toISOString(); writeResults();
  setImmediate(() => app.exit(code));
}
if (RUN) setTimeout(() => { results.errors.push('timeout'); finish(2); }, Number(process.env.SPIKE_TIMEOUT_MS || 240000));

// The GrantFileProtocolExtraPrivileges fuse is off, so file:// cannot serve the UI from the asar.
// Serve it from a custom privileged scheme instead (also lets CSP be a real response header).
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true } }]);
function serveApp(request) {
  const url = new URL(request.url);
  const uiRoot = path.join(__dirname, 'ui');
  const file = path.normalize(path.join(uiRoot, decodeURIComponent(url.pathname)));
  if (url.host !== 'bundle' || !file.startsWith(uiRoot + path.sep) || !fs.existsSync(file)) return new Response('not found', { status: 404 });
  return new Response(fs.readFileSync(file), { headers: { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff' } });
}

// SPK-15: refuse Chromium remote debugging (not covered by the Node inspect fuse).
if (app.commandLine.hasSwitch('remote-debugging-port') || app.commandLine.hasSwitch('remote-debugging-pipe')) {
  results.errors.push('refused: remote debugging switch present');
  finish(3);
}
if (process.env.SPIKE_AUTOEXIT) setTimeout(() => app.exit(0), 6000);

// SPK-15: unpacked native files are outside ASAR integrity, so verify their hash
// against a manifest that lives inside the integrity-checked asar.
function verifyNativeHashes() {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'native-hashes.json'), 'utf8'));
  const base = app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked') : path.join(__dirname, '..');
  const out = [];
  for (const [rel, expected] of Object.entries(manifest)) {
    const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(base, rel))).digest('hex');
    out.push({ rel, ok: actual === expected });
    if (actual !== expected) throw new Error(`native module hash mismatch: ${rel}`);
  }
  return out;
}

function loadedNativeFiles() {
  return process.report.getReport().sharedObjects.filter((p) => p.toLowerCase().endsWith('.node'));
}

const dataDir = path.join(app.getPath('temp'), 'tindahanpos spike data');

function mainProcessDbCheck() {
  const Database = require('better-sqlite3');
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new Database(path.join(dataDir, 'main check.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');
  db.exec('create table if not exists t(id integer primary key, v text)');
  db.prepare('insert into t(v) values (?)').run('main');
  const r = {
    ok: true,
    sqlite: db.prepare('select sqlite_version() v').get().v,
    journal: db.pragma('journal_mode', { simple: true }),
    synchronous: db.pragma('synchronous', { simple: true }),
    rows: db.prepare('select count(*) n from t').get().n,
    nativeFilesLoaded: loadedNativeFiles(),
  };
  db.close();
  return r;
}

let win = null;
let service = null;
let serviceGeneration = 0;

function startService() {
  serviceGeneration += 1;
  const gen = serviceGeneration;
  service = utilityProcess.fork(path.join(__dirname, 'service.js'), [], { serviceName: 'tindahanpos-spike-service', stdio: 'inherit' });
  const { port1, port2 } = new MessageChannelMain();
  service.postMessage({ type: 'init', dataDir }, [port1]);
  service.once('exit', (code) => {
    if (gen !== serviceGeneration) return;
    results.checks.serviceExits = (results.checks.serviceExits || 0) + 1;
    if (win && !win.isDestroyed()) win.webContents.send('service-down', { code });
    setTimeout(startService, 250); // supervisor restart
  });
  const send = () => { try { win.webContents.postMessage('service-port', { generation: gen }, [port2]); (results.checks.portsSent ||= []).push(gen); } catch (e) { results.errors.push('send port: ' + e.message); } };
  results.checks.isLoadingWhenPortReady ||= win.webContents.isLoading(); // spike note: true even after loadFile resolved
  send(); // page is already loaded (loadFile awaited before the first start)
}

function lockDownSession() {
  const blocked = [];
  session.defaultSession.webRequest.onBeforeRequest((details, cb) => {
    const ok = details.url.startsWith('app://bundle/') || details.url.startsWith('devtools://');
    if (!ok) blocked.push(details.url);
    cb({ cancel: !ok });
  });
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  return blocked;
}

app.on('web-contents-created', (_e, contents) => {
  contents.on('will-navigate', (e, url) => { e.preventDefault(); (results.checks.navBlocked ||= []).push(url); });
  contents.setWindowOpenHandler(({ url }) => { (results.checks.windowOpenBlocked ||= []).push(url); return { action: 'deny' }; });
  contents.on('will-attach-webview', (e) => e.preventDefault());
});

process.on('unhandledRejection', (e) => results.errors.push('unhandledRejection: ' + (e && e.stack)));
app.whenReady().then(async () => {
  try {
    results.checks.nativeHashes = verifyNativeHashes();
  } catch (e) {
    results.errors.push(String(e.message));
    return finish(4);
  }
  try { results.checks.mainDb = mainProcessDbCheck(); } catch (e) { results.checks.mainDb = { ok: false, error: String(e && e.stack) }; }
  protocol.handle('app', serveApp);
  const blockedRequests = lockDownSession();

  win = new BrowserWindow({
    width: 900, height: 600, show: true, title: 'TindahanPOS spike',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false, devTools: !app.isPackaged },
  });
  win.webContents.on('console-message', (e) => (results.checks.rendererConsole ||= []).push(`${e.level}: ${e.message} (${e.sourceId}:${e.lineNumber})`));
  win.webContents.on('preload-error', (_e, p, err) => results.errors.push(`preload-error ${p}: ${err}`));
  win.webContents.on('render-process-gone', (_e, d) => results.errors.push(`render-process-gone ${JSON.stringify(d)}`));
  ipcMain.handle('spike:is-run', () => RUN);
  ipcMain.handle('spike:kill-service', () => { const pid = service.pid; service.kill(); return pid; });
  ipcMain.handle('spike:report', async (_e, rendererResults) => {
    results.checks.renderer = rendererResults;
    // Navigation probe from main: try to move the window to a remote page.
    await win.webContents.executeJavaScript("location.href='https://example.com/'; true").catch(() => {});
    await new Promise((r) => setTimeout(r, 800));
    results.checks.urlAfterNavProbe = win.webContents.getURL();
    results.checks.blockedRequests = blockedRequests;
    results.checks.mainNativeFilesAtEnd = loadedNativeFiles();
    finish(0);
  });
  await win.loadURL('app://bundle/index.html');
  try { startService(); results.checks.serviceStarted = true; } catch (e) { results.errors.push('startService: ' + (e && e.stack)); }
});

app.on('window-all-closed', () => app.quit());
