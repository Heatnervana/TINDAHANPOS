// T066 / US5 in the real app: the owner re-issues the recovery code in Settings (AC-504), signs out,
// then uses "Forgot owner password" with the new code (AC-501). The old code no longer works, and the
// screen explains there is no back door (AC-503). Synthetic data only.
import { expect, test, type Page } from '@playwright/test';
import { launchApp } from '../support/app.ts';
import { OWNER_PASSWORD, setUpStore } from '../support/setup.ts';

const NEW_PASSWORD = 'synthetic-pass-2';

async function writeDown(page: Page): Promise<string> {
  const code = (await page.getByTestId('recovery-code').textContent())?.trim() ?? '';
  expect(code).toMatch(/^[0-9A-Z]{5}(-[0-9A-Z]{5}){3}$/);
  await page.getByTestId('recovery-saved').check();
  await page.getByTestId('recovery-done').click();
  return code;
}

test('the owner re-issues the recovery code, then resets a forgotten password with it', async () => {
  const { app, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    let first = '';
    await setUpStore(page, async (p) => {
      first = (await p.getByTestId('recovery-code').textContent())?.trim() ?? '';
    });

    // AC-504: Settings → Recovery code, with the password typed again.
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByTestId('reissue-password').fill(OWNER_PASSWORD);
    await page.getByTestId('reissue-code').click();
    await expect(page.getByRole('heading', { name: 'Write down your new recovery code' })).toBeVisible();
    const second = await writeDown(page);
    expect(second).not.toBe(first);

    // AC-501: signed out, the owner forgot the password.
    await page.getByTestId('sign-out').click();
    await page.getByTestId('forgot-owner').click();
    await expect(page.getByTestId('no-back-door')).toContainText('no back door'); // AC-503
    await page.getByTestId('recover-code').fill(first);
    await page.getByTestId('recover-password').fill(NEW_PASSWORD);
    await page.getByTestId('recover-again').fill(NEW_PASSWORD);
    await page.getByTestId('recover-submit').click();
    await expect(page.getByText('That recovery code does not work')).toBeVisible();

    await page.getByTestId('recover-code').fill(second.toLowerCase());
    await page.getByTestId('recover-password').fill(NEW_PASSWORD);
    await page.getByTestId('recover-again').fill(NEW_PASSWORD);
    await page.getByTestId('recover-submit').click();
    const third = await writeDown(page);
    expect(third).not.toBe(second);

    // Back on the sign-in list: the new password works.
    await expect(page.getByTestId('sign-in')).toBeVisible();
    await page.getByTestId('user-row').filter({ hasText: 'Nena Santos' }).click();
    await page.getByLabel('Password for Nena Santos').fill(NEW_PASSWORD);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('signed-in-as')).toHaveText('Nena Santos · Owner');
  } finally {
    await close();
  }
});
