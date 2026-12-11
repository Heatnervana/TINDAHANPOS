// T063 / US7 in the real app: the owner backs up to a chosen folder (the Windows folder dialog is
// replaced by a stub in the main process) and sees the path and size; a folder that is gone gives
// a message that says what to do and leaves nothing behind. Synthetic data only.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { launchApp } from '../support/app.ts';
import { setUpStore } from '../support/setup.ts';

test('the owner backs up to a chosen folder; a missing folder is explained', async () => {
  const { app, close } = await launchApp();
  const usb = mkdtempSync(path.join(tmpdir(), 'tindahanpos usb '));
  try {
    const page = await app.firstWindow();
    await setUpStore(page);
    await page.getByRole('button', { name: 'Settings' }).click();

    const pick = (dir: string) =>
      app.evaluate(({ dialog }, folder) => {
        dialog.showOpenDialog = (() =>
          Promise.resolve({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
      }, dir);

    // AC-701: one verified file; the window shows where it is and how big.
    await pick(usb);
    await page.getByTestId('backup-now').click();
    const result = page.getByTestId('backup-result');
    await expect(result).toContainText('Backed up and checked');
    const files = readdirSync(usb);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^tindahanpos-backup-\d{8}-\d{6}\.db$/);
    await expect(result).toContainText(files[0]!);
    await expect(result).toContainText(/\d+\.\d (KB|MB)/);
    expect(readFileSync(path.join(usb, files[0]!)).subarray(0, 15).toString()).toBe(
      'SQLite format 3',
    );

    // AC-702: the drive was unplugged. Nothing is written; the message says what to do.
    const gone = path.join(usb, 'unplugged');
    await pick(gone);
    await page.getByTestId('backup-now').click();
    await expect(page.getByText(/cannot write there/)).toBeVisible();
    expect(existsSync(gone)).toBe(false);
    expect(readdirSync(usb)).toEqual(files);
  } finally {
    await close();
    rmSync(usb, { recursive: true, force: true });
  }
});
