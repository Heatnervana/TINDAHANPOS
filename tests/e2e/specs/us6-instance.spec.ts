// T046: one instance per PC (AC-605, FR-004; research R-8).
//   - A second launch by the same Windows user exits at once and brings the running window forward
//     (Electron's single-instance lock).
//   - A second launch that Electron's lock cannot see (another Windows user has another profile
//     folder) is stopped by the service's machine-wide lock before it opens any store, and explains
//     that the app is already open. The automated stand-in is a second profile folder
//     (--user-data-dir); the real second Windows user is a manual check on ENV-A.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication } from '@playwright/test';
import { desktopDir, launchApp, mainEntry, servicePid } from '../support/app.ts';

const electronExe = createRequire(path.join(desktopDir, 'package.json'))('electron') as string;

interface Exit {
  code: number | null;
  stderr: string;
}

/** Starts a second copy of the app outside Playwright and waits for it to exit by itself. */
function secondLaunch(dataDir: string, extraArgs: string[] = []): Promise<Exit> {
  return new Promise((resolve, reject) => {
    const child = spawn(electronExe, [mainEntry, ...extraArgs], {
      cwd: desktopDir,
      env: {
        ...process.env,
        ELECTRON_RENDERER_URL: '',
        TINDAHANPOS_DATA_DIR: dataDir,
        TINDAHANPOS_FATAL_TO_STDERR: '1',
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`the second launch did not exit: ${stderr}`));
    }, 30_000);
    child.on('error', reject);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, stderr });
    });
  });
}

const windowState = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((w) => ({ minimized: w.isMinimized() })),
  );

test('a second launch by the same Windows user brings the open window forward', async () => {
  const { app, dataDir, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    await expect(page.getByTestId('start-setup')).toBeVisible();
    const pid = await servicePid(app);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.minimize());
    await expect.poll(() => windowState(app)).toEqual([{ minimized: true }]);

    const second = await secondLaunch(dataDir);
    expect(second.code).toBe(0);
    await expect.poll(() => windowState(app)).toEqual([{ minimized: false }]);
    // The running app is unaffected: same service process, still answering.
    expect(await servicePid(app)).toBe(pid);
    await expect(page.getByTestId('start-setup')).toBeVisible();
  } finally {
    await close();
  }
});

test('a launch Electron cannot see (another profile) is stopped by the machine-wide lock', async () => {
  const { app, dataDir, close } = await launchApp();
  const otherProfile = mkdtempSync(path.join(tmpdir(), 'tindahanpos other user '));
  try {
    const page = await app.firstWindow();
    await expect(page.getByTestId('start-setup')).toBeVisible();
    const pid = await servicePid(app);

    const second = await secondLaunch(dataDir, [`--user-data-dir=${otherProfile}`]);
    expect(second.code).toBe(4);
    expect(second.stderr).toMatch(
      /TINDAHANPOS_FATAL ALREADY_RUNNING: TindahanPOS is already open on this PC \(Windows user .+\)\. Close it there first\./,
    );
    expect(await servicePid(app)).toBe(pid);
    await expect(page.getByTestId('start-setup')).toBeVisible();
  } finally {
    await close();
    rmSync(otherProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
