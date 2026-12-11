// T059 / US4 in the real app: the owner filters the audit history with the keyboard, exports it to a
// chosen folder (the Windows folder dialog is replaced by a stub in the main process) and checks it
// for changes; a cashier sees it once with the owner's approval. Synthetic data only.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { launchApp } from '../support/app.ts';
import { OWNER_PASSWORD, setUpStore } from '../support/setup.ts';

test('the owner filters, exports and checks the audit history; a cashier sees it with approval', async () => {
  const { app, close } = await launchApp();
  const exportDir = mkdtempSync(path.join(tmpdir(), 'tindahanpos audit export '));
  try {
    const page = await app.firstWindow();
    await setUpStore(page);

    // A cashier, so there is something to filter by.
    await page.getByRole('button', { name: 'People' }).click();
    await page.getByTestId('add-user').click();
    await page.getByLabel('Name', { exact: true }).fill('Cris Cashier');
    await page.getByLabel('Username').fill('cris');
    await page.getByLabel('PIN (4 to 6 digits)').fill('2580');
    await page.getByLabel('Type the PIN again').fill('2580');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('users-done')).toBeVisible();

    // AC-401: the last 7 days are shown at once, oldest first; filter by event.
    await page.getByRole('button', { name: 'Audit history' }).click();
    const rows = page.getByTestId('audit-row');
    await expect(rows.first()).toContainText('Store set up');
    await page.getByTestId('audit-event').selectOption('user.created');
    await page.getByTestId('audit-show').click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Person added');
    await expect(rows.first()).toContainText('Nena Santos');

    // Arrow keys move between rows.
    await page.getByTestId('audit-event').selectOption('');
    await page.getByTestId('audit-show').click();
    await expect(rows.nth(2)).toBeVisible();
    await rows.first().focus();
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(1)).toBeFocused();

    // AC-404: export to the chosen folder.
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = (() =>
        Promise.resolve({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog;
    }, exportDir);
    await page.getByRole('button', { name: 'Export to a file…' }).click();
    await expect(page.getByTestId('audit-note')).toContainText('Saved');
    const files = readdirSync(exportDir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^audit-\d{8}-\d{6}\.csv$/);
    const csv = readFileSync(path.join(exportDir, files[0]!), 'utf8');
    expect(csv).toContain('store.created');
    expect(csv).not.toContain(OWNER_PASSWORD);
    expect(csv).not.toContain('2580');

    // AC-403: on demand, an intact history.
    await page.getByTestId('audit-check').click();
    await expect(page.getByTestId('audit-note')).toHaveText(
      'No changes found: the audit history is as TindahanPOS wrote it.',
    );
    await expect(page.getByTestId('audit-integrity-banner')).toHaveCount(0);

    // US3: a cashier asks the owner to show one filter.
    await page.getByTestId('sign-out').click();
    await page.getByTestId('user-row').filter({ hasText: 'Cris Cashier' }).click();
    await page.getByLabel('PIN for Cris Cashier').fill('2580');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Audit history' }).click();
    await expect(rows).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Export to a file…' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Ask a manager to show' }).click();
    const dialog = page.getByTestId('ask-manager');
    await dialog.getByTestId('user-row').filter({ hasText: 'Nena Santos' }).click();
    await page.getByTestId('override-reason').fill('Check today’s sign-ins');
    await page.getByTestId('override-secret').fill(OWNER_PASSWORD);
    await dialog.getByRole('button', { name: 'Approve' }).click();
    await expect(rows.first()).toBeVisible();
    await expect(page.getByText("Shown with a manager's approval")).toBeVisible();
  } finally {
    await close();
    rmSync(exportDir, { recursive: true, force: true });
  }
});
