// S1/T070 review fixes (a11y-4, -6, -7, -8, -9, -10) in the real app. Written after the fixes; the
// evidence records that. Synthetic data only.
import { expect, test, type Page } from '@playwright/test';
import { launchApp } from '../support/app.ts';
import { setUpStore } from '../support/setup.ts';

const focusedTestId = (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName);

test('focus returns, names say who, errors belong to their field, the pad keeps focus', async () => {
  const { app, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    // a11y-10: the recovery code is not named through a paragraph's aria-label.
    await setUpStore(page, async (p) => {
      await expect(p.locator('p[aria-label]')).toHaveCount(0);
      await expect(p.getByText(/^Recovery code: [0-9A-Z] [0-9A-Z]/)).toHaveCount(1);
    });

    // a11y-6: closing the Add panel puts focus back on "Add a person".
    await page.getByRole('button', { name: 'People' }).click();
    await page.getByTestId('add-user').click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByTestId('add-user')).toBeFocused();
    await page.getByTestId('add-user').click();
    await page.getByLabel('Name', { exact: true }).fill('Cris Cashier');
    await page.getByLabel('Username').fill('cris');
    await page.getByLabel('PIN (4 to 6 digits)').fill('2580');
    await page.getByLabel('Type the PIN again').fill('2580');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('users-done')).toHaveText('Cris Cashier can now sign in.');

    // a11y-8: row buttons name the person; a11y-6: Cancel returns focus to the row's button.
    const reset = page.getByRole('button', { name: 'Reset PIN for Cris Cashier' });
    await expect(reset).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Edit Cris Cashier' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Turn off Cris Cashier' })).toHaveCount(1);
    await reset.click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(reset).toBeFocused();

    // Sign out: the sign-in screen's heading has focus (a11y-6).
    await page.getByTestId('sign-out').click();
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();

    // a11y-9 and a11y-7 on the PIN step.
    await page.getByTestId('user-row').filter({ hasText: 'Cris Cashier' }).click();
    const secret = page.getByTestId('secret');
    await expect(secret).toBeFocused();
    await page.getByRole('button', { name: '1', exact: true, includeHidden: true }).click();
    await page.getByRole('button', { name: 'Clear', includeHidden: true }).click();
    await expect(secret).toBeFocused();
    await page.keyboard.type('1111');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert')).toHaveText('That PIN or password is not right. Try again.');
    const pinField = page.getByTestId('secret');
    await expect(pinField).toHaveAttribute('aria-invalid', 'true');
    const describedBy = await pinField.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    await expect(page.locator(`[id="${describedBy}"]`)).toHaveText(/not right/);
    // Esc goes back to the list; focus lands on the heading, not on nothing.
    await page.keyboard.press('Escape');
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();

    // a11y-4: the cashier asks for approval; Tab stays inside, and focus comes back on Cancel.
    await page.getByTestId('user-row').filter({ hasText: 'Cris Cashier' }).click();
    await page.getByTestId('secret').fill('2580');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('signed-in-as')).toHaveText('Cris Cashier · Cashier');
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByTestId('idle-minutes').fill('7');
    await page.getByTestId('idle-save').click();
    const dialog = page.getByTestId('ask-manager');
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    }
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Shift+Tab');
      expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    }
    // "Someone else" keeps focus in the prompt, so Esc still closes it.
    await dialog.getByTestId('user-row').first().click();
    await dialog.getByRole('button', { name: 'Someone else' }).click();
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(await focusedTestId(page)).toBe('idle-save');
  } finally {
    await close();
  }
});
