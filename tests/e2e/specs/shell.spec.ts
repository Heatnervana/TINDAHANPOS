import { expect, test } from '@playwright/test';
import { launchApp } from '../support/app.ts';

test('the shell opens offline from the app:// scheme with an isolated renderer', async () => {
  const app = await launchApp();
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole('heading', { name: 'TindahanPOS' })).toBeVisible();
    await expect(page.getByTestId('build-id')).toContainText(/Build \d+\.\d+\.\d+\+/);
    expect(page.url()).toBe('app://bundle/index.html');
    const exposed = await page.evaluate(() => ({
      require: typeof (globalThis as Record<string, unknown>)['require'],
      process: typeof (globalThis as Record<string, unknown>)['process'],
      bridgeKeys: Object.keys((window as unknown as { pos: object }).pos),
    }));
    expect(exposed).toEqual({ require: 'undefined', process: 'undefined', bridgeKeys: ['build'] });
  } finally {
    await app.close();
  }
});
