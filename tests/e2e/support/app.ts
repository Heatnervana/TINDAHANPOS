import path from 'node:path';
import { _electron as electron, type ElectronApplication } from '@playwright/test';

const desktopDir = path.resolve(import.meta.dirname, '..', '..', '..', 'apps', 'desktop');

export async function launchApp(): Promise<ElectronApplication> {
  return electron.launch({
    cwd: desktopDir,
    args: [path.join(desktopDir, 'out', 'main', 'index.js')],
    env: { ...process.env, ELECTRON_RENDERER_URL: '' },
  });
}
