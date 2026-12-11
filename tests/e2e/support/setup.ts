// Shared e2e steps: first-run setup by keyboard (AC-102). Synthetic data only.
import { expect, type Locator, type Page } from '@playwright/test';

export const STORE = 'Sari-Sari ni Aling Nena';
export const OWNER_PASSWORD = 'synthetic-pass-1';

/** Presses Tab until `target` has focus: proves it is reachable by keyboard, in tab order. */
export async function tabTo(page: Page, target: Locator, max = 25): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

/** First-run setup by keyboard; afterwards the owner is signed in (AC-102). */
export async function setUpStore(
  page: Page,
  lockDuringRecoveryCode?: (page: Page) => Promise<void>,
): Promise<void> {
  await expect(page.getByTestId('start-setup')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.type(STORE);
  await page.keyboard.press('Tab');
  await page.keyboard.type('Purok 3, Barangay Uno');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Register name')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Your name')).toBeFocused();
  for (const value of ['Nena Santos', 'nena', OWNER_PASSWORD, OWNER_PASSWORD]) {
    await page.keyboard.type(value);
    await page.keyboard.press('Tab');
  }
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('recovery-saved')).toBeFocused();
  await lockDuringRecoveryCode?.(page);
  await page.keyboard.press('Space');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByTestId('signed-in-as')).toHaveText('Nena Santos · Owner');
}
