import { spawn } from 'node:child_process';
import { expect, test } from '@playwright/test';
import electronPath from 'electron';
import { desktopDir, launchApp, mainEntry, servicePid } from '../support/app.ts';

test('the shell opens offline from the app:// scheme with an isolated renderer', async () => {
  const { app, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole('heading', { name: 'TindahanPOS' })).toBeVisible();
    await expect(page.getByTestId('build-id')).toContainText(/Build \d+\.\d+\.\d+\+/);
    expect(page.url()).toBe('app://bundle/index.html');
    const exposed = await page.evaluate(() => ({
      require: typeof (globalThis as Record<string, unknown>)['require'],
      process: typeof (globalThis as Record<string, unknown>)['process'],
      bridgeKeys: Object.keys(window.pos),
      frozen: Object.isFrozen(window.pos),
    }));
    expect(exposed).toEqual({ require: 'undefined', process: 'undefined', bridgeKeys: ['build', 'invoke', 'on', 'pickFolder'], frozen: true });
  } finally {
    await close();
  }
});

test('Phase 2 checkpoint: the window reaches the core service through app.status', async () => {
  const { app, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    await expect(page.getByTestId('app-mode')).toHaveAttribute('data-mode', 'noStore');
    await expect(page.getByTestId('app-mode')).toHaveText('No store set up yet');
    const status = await page.evaluate(() => window.pos.invoke({ type: 'app.status', v: 1, payload: {} }));
    expect(status).toEqual({
      status: 'ok',
      result: { mode: 'noStore', appVersion: expect.any(String), schemaVersion: null, diskState: expect.stringMatching(/^(ok|warning|critical)$/) },
    });
  } finally {
    await close();
  }
});

test('the bridge only forwards published commands and events', async () => {
  const { app, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    const results = await page.evaluate(async () => {
      const unknown = await window.pos.invoke({ type: 'audit.delete', v: 1, payload: {} });
      const noOpId = await window.pos.invoke({ type: 'auth.lock', v: 1, payload: {} });
      const huge = await window.pos.invoke({ type: 'app.status', v: 1, payload: { pad: 'x'.repeat(70_000) } });
      let badEvent = 'accepted';
      try {
        window.pos.on('shell.exec' as never, () => undefined);
      } catch {
        badEvent = 'refused';
      }
      return { unknown, noOpId, huge, badEvent };
    });
    expect(results.unknown).toMatchObject({ status: 'rejected', error: { code: 'UNKNOWN_COMMAND' } });
    expect(results.noOpId).toMatchObject({ status: 'rejected', error: { code: 'VALIDATION' } });
    expect(results.huge).toMatchObject({ status: 'rejected', error: { code: 'PAYLOAD_TOO_LARGE' } });
    expect(results.badEvent).toBe('refused');
  } finally {
    await close();
  }
});

test('a second launch for the same Windows user exits and leaves the first one running (R-8)', async () => {
  const first = await launchApp();
  try {
    const page = await first.app.firstWindow();
    await expect(page.getByTestId('app-mode')).toHaveAttribute('data-mode', 'noStore');
    const code = await new Promise<number | null>((resolve, reject) => {
      const second = spawn(electronPath as unknown as string, [mainEntry], {
        cwd: desktopDir,
        env: { ...process.env, ELECTRON_RENDERER_URL: '', TINDAHANPOS_DATA_DIR: first.dataDir },
        stdio: 'ignore',
      });
      const timer = setTimeout(() => {
        second.kill();
        reject(new Error('second instance did not exit'));
      }, 15_000);
      second.once('exit', (c) => {
        clearTimeout(timer);
        resolve(c);
      });
    });
    expect(code).toBe(0);
    expect(await page.evaluate(() => window.pos.invoke({ type: 'app.status', v: 1, payload: {} }))).toMatchObject({ status: 'ok' });
  } finally {
    await first.close();
  }
});

test('the service is restarted after it is killed, and the window reconnects', async () => {
  const { app, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    await expect(page.getByTestId('app-mode')).toHaveAttribute('data-mode', 'noStore');
    const pid = await servicePid(app);
    expect(pid).not.toBeNull();
    process.kill(pid ?? 0);
    await expect.poll(() => servicePid(app), { timeout: 10_000 }).not.toBe(pid);
    await expect
      .poll(async () => (await page.evaluate(() => window.pos.invoke({ type: 'app.status', v: 1, payload: {} }))).status, {
        timeout: 10_000,
      })
      .toBe('ok');
  } finally {
    await close();
  }
});
