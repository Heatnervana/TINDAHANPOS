// T054: US3 in the real app. A cashier changes the idle lock with the owner's approval on the same
// screen (AC-301); a wrong password and a cancel run nothing (AC-302). Synthetic data only.
import { expect, test } from '@playwright/test';
import { launchApp } from '../support/app.ts';
import { OWNER_PASSWORD, setUpStore } from '../support/setup.ts';

test('a cashier asks the owner to approve an idle-lock change; wrong password and cancel run nothing', async () => {
  const { app, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    await setUpStore(page);

    // The owner adds a cashier, then signs out.
    await page.getByRole('button', { name: 'People' }).click();
    await page.getByTestId('add-user').click();
    await page.getByLabel('Name', { exact: true }).fill('Cris Cashier');
    await page.getByLabel('Username').fill('cris');
    await page.getByLabel('PIN (4 to 6 digits)').fill('2580');
    await page.getByLabel('Type the PIN again').fill('2580');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('users-done')).toHaveText('Cris Cashier can now sign in.');
    await page.getByTestId('sign-out').click();

    // The cashier signs in and opens Settings.
    await page.getByTestId('user-row').filter({ hasText: 'Cris Cashier' }).click();
    await page.getByLabel('PIN for Cris Cashier').fill('2580');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('signed-in-as')).toHaveText('Cris Cashier · Cashier');
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByTestId('idle-minutes').fill('7');
    await page.getByRole('button', { name: 'Ask a manager to save' }).click();

    // Cancel: the dialog closes and nothing changes.
    const dialog = page.getByTestId('ask-manager');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);

    await page.getByRole('button', { name: 'Ask a manager to save' }).click();
    await expect(dialog.getByText('Change the idle lock to 7 minutes')).toBeVisible();
    // Only managers and owners are offered, never the cashier asking.
    await expect(dialog.getByTestId('user-row')).toHaveCount(1);
    await dialog.getByTestId('user-row').filter({ hasText: 'Nena Santos' }).click();
    await expect(page.getByTestId('override-reason')).toBeFocused();
    await page.keyboard.type('Busy store, shorter lock');
    await page.getByTestId('override-secret').fill('not-the-password');
    await dialog.getByRole('button', { name: 'Approve' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'That PIN or password is not right. Try again.',
    );

    await page.getByTestId('override-secret').fill(OWNER_PASSWORD);
    await dialog.getByRole('button', { name: 'Approve' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByRole('status').filter({ hasText: 'The screen now locks after 7 idle minutes.' }),
    ).toBeVisible();
    // The cashier is still the one signed in; the owner was never signed in.
    await expect(page.getByTestId('signed-in-as')).toHaveText('Cris Cashier · Cashier');
  } finally {
    await close();
  }
});
