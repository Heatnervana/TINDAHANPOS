import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron as electron, type ElectronApplication } from '@playwright/test';

export const desktopDir = path.resolve(import.meta.dirname, '..', '..', '..', 'apps', 'desktop');
export const mainEntry = path.join(desktopDir, 'out', 'main', 'index.js');

export interface LaunchedApp {
  app: ElectronApplication;
  dataDir: string;
  /** Closes the app and deletes its data folder, unless `keepData` (to relaunch on the same data). */
  close: (options?: { keepData?: boolean }) => Promise<void>;
}

/** Launches the unpackaged build with its own temporary data folder (never %PROGRAMDATA%). */
export async function launchApp(
  dataDir = mkdtempSync(path.join(tmpdir(), 'tindahanpos e2e ')),
): Promise<LaunchedApp> {
  const app = await electron.launch({
    cwd: desktopDir,
    args: [mainEntry],
    env: { ...process.env, ELECTRON_RENDERER_URL: '', TINDAHANPOS_DATA_DIR: dataDir },
  });
  return {
    app,
    dataDir,
    close: async (options) => {
      await app.close();
      if (options?.keepData) return;
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}

/** PID of the core service utilityProcess, read from Electron's process metrics in main. */
export async function servicePid(app: ElectronApplication): Promise<number | null> {
  return app.evaluate(({ app: electronApp }) => {
    const m = electronApp
      .getAppMetrics()
      .find((p) => p.type === 'Utility' && p.name === 'TindahanPOS Service');
    return m?.pid ?? null;
  });
}
