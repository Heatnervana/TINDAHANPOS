// T069 / US8 in the real app: a manager opens Settings → About & diagnostics, sees the versions,
// store ID and data folder, and saves a support file that holds no secret (AC-801). The Windows
// folder dialog is replaced by a stub. Recovery mode (AC-802) is in us6-startup.spec.ts.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { scanBundle } from '../../../tools/scan-bundle.ts';
import { launchApp } from '../support/app.ts';
import { OWNER_PASSWORD, setUpStore } from '../support/setup.ts';

test('the owner sees diagnostics and saves a support file with no secret in it', async () => {
  const { app, dataDir, close } = await launchApp();
  const usb = mkdtempSync(path.join(tmpdir(), 'tindahanpos usb '));
  try {
    const page = await app.firstWindow();
    await setUpStore(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    const diag = page.getByTestId('diagnostics');
    await expect(diag).toBeVisible();
    await expect(page.getByTestId('diag-data-location')).toHaveText(dataDir);
    await expect(page.getByTestId('diag-store-id')).toHaveText(/^[0-9a-f-]{36}$/);
    await expect(page.getByTestId('diag-build-id')).toHaveText(
      (await page.getByTestId('build-id').textContent())!.replace(/^Build /, ''),
    );
    await expect(page.getByTestId('diag-last-backup')).toHaveText('Never');

    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (() =>
        Promise.resolve({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
    }, usb);
    await page.getByTestId('diag-export').click();
    await expect(page.getByTestId('diag-result')).toContainText('Support file saved');
    const [file] = readdirSync(usb);
    expect(file).toMatch(/^tindahanpos-support-\d{8}-\d{6}\.json$/);
    const text = readFileSync(path.join(usb, file!), 'utf8');
    expect(JSON.parse(text)).toMatchObject({ checks: { opened: true, quickCheck: 'ok' } });
    expect(scanBundle(text, [OWNER_PASSWORD])).toEqual([]);
  } finally {
    await close();
    rmSync(usb, { recursive: true, force: true });
  }
});
