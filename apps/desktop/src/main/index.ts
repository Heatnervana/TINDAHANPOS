// TindahanPOS main process (scaffold, task T006).
// Phase 2 (T022) adds the single-instance lock, IPC router, permission handlers and the service host.
// Amendments from the gate G-A spikes (ADR-0001) that the bare shell already needs are applied here.
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, protocol } from 'electron';

const APP_SCHEME = 'app';
const APP_HOST = 'bundle';
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

// ADR-0001 amendment 5: no fuse covers Chromium remote debugging, so a packaged build refuses it.
// Unpackaged builds (dev, Playwright e2e) need it, so the check applies only when packaged.
if (
  app.isPackaged &&
  (app.commandLine.hasSwitch('remote-debugging-port') ||
    app.commandLine.hasSwitch('remote-debugging-pipe'))
) {
  app.exit(3);
}

// ADR-0001 amendment 1: the GrantFileProtocolExtraPrivileges fuse is off, so the UI is served
// from a privileged custom scheme instead of file://. CSP is sent as a response header.
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true } },
]);

function serveRenderer(request: Request): Response {
  const url = new URL(request.url);
  const root = path.join(import.meta.dirname, '..', 'renderer');
  const file = path.normalize(path.join(root, decodeURIComponent(url.pathname)));
  if (url.host !== APP_HOST || !file.startsWith(root + path.sep) || !existsSync(file)) {
    return new Response('Not found', { status: 404 });
  }
  return new Response(readFileSync(file), {
    headers: {
      'content-type': MIME[path.extname(file)] ?? 'application/octet-stream',
      'content-security-policy': CSP,
      'x-content-type-options': 'nosniff',
    },
  });
}

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL'];
    if (!(devUrl && !app.isPackaged && url.startsWith(devUrl))) event.preventDefault();
  });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

async function createWindow(): Promise<void> {
  const win = new BrowserWindow({
    width: 1366,
    height: 768,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    title: 'TindahanPOS',
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(import.meta.dirname, '..', 'preload', 'index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      devTools: !app.isPackaged,
    },
  });
  win.once('ready-to-show', () => win.show());

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl && !app.isPackaged) {
    await win.loadURL(devUrl);
  } else {
    await win.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html`);
  }
}

app.on('window-all-closed', () => app.quit());

// No top-level await: test harnesses (Playwright _electron) hold the 'ready' event until the main
// module has finished evaluating, so awaiting it at the top level would deadlock.
void app.whenReady().then(async () => {
  protocol.handle(APP_SCHEME, serveRenderer);
  await createWindow();
});
