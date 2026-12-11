// S1/T073 review fixes in the main process (electron-ipc-1, electron-ipc-2). Written before the fix.
import { expect, test } from '@playwright/test';
import { launchApp } from '../support/app.ts';

test('the app has no menu: no reload, close or web links from the keyboard', async () => {
  const { app, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    await expect(page.getByText('No store set up yet')).toBeVisible();
    const menus = await app.evaluate(({ Menu, BrowserWindow }) => ({
      app: Menu.getApplicationMenu() === null,
      window: BrowserWindow.getAllWindows().every((w) => w.isMenuBarVisible() === false),
    }));
    expect(menus).toEqual({ app: true, window: true });
    // Ctrl+R would reload (and sign the window out); with no menu it does nothing.
    let reloaded = false;
    page.on('framenavigated', () => (reloaded = true));
    await page.keyboard.press('Control+R');
    await page.waitForTimeout(500);
    expect(reloaded).toBe(false);
  } finally {
    await close();
  }
});

test('a crashed window comes back by itself', async () => {
  const { app, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    await expect(page.getByText('No store set up yet')).toBeVisible();
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.webContents.forcefullyCrashRenderer(),
    );
    // Playwright keeps its page object marked as crashed, so the reloaded page is read through main.
    await expect
      .poll(
        () =>
          app.evaluate(async ({ BrowserWindow }) => {
            const wc = BrowserWindow.getAllWindows()[0]?.webContents;
            if (!wc || wc.isCrashed() || wc.isLoading()) return '';
            try {
              return (await wc.executeJavaScript('document.body.innerText')) as string;
            } catch {
              return ''; // the frame is being replaced
            }
          }),
        { timeout: 20_000 },
      )
      .toContain('No store set up yet');
  } finally {
    await close();
  }
});
