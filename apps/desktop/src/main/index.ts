// TindahanPOS main process (tasks T006, T022). Main owns windows, the single-instance lock and the
// service lifecycle; it never handles business data. Amendments from the gate G-A spikes (ADR-0001)
// are applied here. Fuses are set at packaging time by electron-builder (electron-builder.yml).
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  protocol,
  session,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron';
import { ServiceSupervisor } from './service.ts';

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
// research R-8: one instance per Windows user here; the service adds a machine-wide lock for other users.
if (!app.requestSingleInstanceLock()) {
  app.exit(0);
}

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

/** Data folder: %PROGRAMDATA%\\TindahanPOS when installed; a per-user dev folder (or an override) unpackaged. */
function resolveDataDir(): string {
  const override = process.env['TINDAHANPOS_DATA_DIR'];
  if (!app.isPackaged && override) return path.resolve(override);
  if (!app.isPackaged) return path.join(app.getPath('userData'), 'dev-data');
  return path.join(process.env['PROGRAMDATA'] ?? 'C:\\ProgramData', 'TindahanPOS');
}

let mainWindow: BrowserWindow | null = null;
let supervisor: ServiceSupervisor | null = null;

/** Only our own window's top frame, showing our own UI, may ask for a service port. */
function isTrustedSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  if (
    !mainWindow ||
    event.sender !== mainWindow.webContents ||
    !frame ||
    frame !== event.sender.mainFrame
  ) {
    return false;
  }
  if (frame.url.startsWith(`${APP_SCHEME}://${APP_HOST}/`)) return true;
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  return Boolean(devUrl && !app.isPackaged && frame.url.startsWith(devUrl));
}

ipcMain.on('pos:connect', (event) => {
  if (isTrustedSender(event)) supervisor?.connect(event.sender);
});

// The Windows folder picker for exports and backups (T059, T063). The window only learns the path the
// person chose; the service checks and writes the file.
ipcMain.handle('pos:pickFolder', async (event): Promise<string | null> => {
  if (!isTrustedSender(event) || !mainWindow) return null;
  const picked = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose a folder',
    properties: ['openDirectory', 'createDirectory'],
  });
  return picked.canceled ? null : (picked.filePaths[0] ?? null);
});

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL'];
    if (!(devUrl && !app.isPackaged && url.startsWith(devUrl))) event.preventDefault();
  });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

const MAX_RENDERER_CRASHES = 3;
const RENDERER_CRASH_WINDOW_MS = 60_000;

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
  mainWindow = win;
  // A crashed or killed window reloads by itself (review T073 electron-ipc-2). The service ended its
  // sessions, so it opens on the sign-in screen; saved sales are in the store. A window that keeps
  // crashing is not reloaded in a loop.
  const crashes: number[] = [];
  win.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || win.isDestroyed()) return;
    const now = Date.now();
    while (crashes.length > 0 && now - crashes[0]! > RENDERER_CRASH_WINDOW_MS) crashes.shift();
    crashes.push(now);
    if (crashes.length > MAX_RENDERER_CRASHES) {
      dialog.showErrorBox(
        'TindahanPOS',
        'The window stopped working several times. Close TindahanPOS and open it again. Sales that were completed are saved.',
      );
      return;
    }
    win.webContents.reload();
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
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
  // No menu at all (review T073 electron-ipc-1): Electron's default one has Reload (Ctrl+R), Close
  // (Ctrl+W) and Help links that open a web browser, even when the bar is hidden.
  Menu.setApplicationMenu(null);
  // The UI never needs camera, microphone, notifications, USB, HID or any other permission.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.setDevicePermissionHandler(() => false);
  protocol.handle(APP_SCHEME, serveRenderer);

  supervisor = new ServiceSupervisor(
    path.join(import.meta.dirname, 'service.js'),
    {
      dataDir: resolveDataDir(),
      appVersion: __TINDAHANPOS_BUILD__.version,
      buildId: __TINDAHANPOS_BUILD__.buildId,
    },
    {
      onFatal: (reason) => {
        const holder = reason.holder as { user?: string } | null | undefined;
        const message =
          reason.code === 'ALREADY_RUNNING'
            ? `TindahanPOS is already open on this PC${holder?.user ? ` (Windows user ${holder.user})` : ''}. Close it there first.`
            : 'TindahanPOS could not start its store service. Restart the PC; if this keeps happening, contact support.';
        // e2e (T046): an unpackaged build can print the message instead of a modal box, which a
        // test cannot dismiss. A packaged build always shows the box.
        if (!app.isPackaged && process.env['TINDAHANPOS_FATAL_TO_STDERR'] === '1') {
          process.stderr.write(`TINDAHANPOS_FATAL ${reason.code}: ${message}\n`);
        } else {
          dialog.showErrorBox('TindahanPOS', message);
        }
        app.exit(4);
      },
    },
  );
  supervisor.start();
  await createWindow();
});

app.on('before-quit', () => supervisor?.stop());
