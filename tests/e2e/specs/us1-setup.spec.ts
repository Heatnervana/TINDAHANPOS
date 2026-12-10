// T029: US1 setup in the real app, keyboard only (AC-102, AC-103, AC-104, AC-105).
import { rmSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { launchApp } from '../support/app.ts';

async function typeAndTab(page: Page, ...values: string[]) {
  for (const [i, v] of values.entries()) {
    if (v) await page.keyboard.type(v);
    if (i < values.length - 1) await page.keyboard.press('Tab');
  }
}

async function fillBusinessAndRegister(page: Page) {
  await expect(page.getByRole('heading', { name: 'Welcome to TindahanPOS' })).toBeVisible();
  await expect(page.getByTestId('start-setup')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('setup-step')).toHaveText('Step 1 of 3: Business');
  await expect(page.getByLabel('Business name')).toBeFocused();
  await typeAndTab(page, 'Sari-Sari ni Aling Nena', 'Purok 3, Barangay Uno');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('setup-step')).toHaveText('Step 2 of 3: Register');
  await expect(page.getByLabel('Register name')).toBeFocused();
  await expect(page.getByLabel('Register name')).toHaveValue('Counter 1');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('setup-step')).toHaveText('Step 3 of 3: Owner account');
  await expect(page.getByLabel('Your name')).toBeFocused();
}

test('an owner sets up the store with the keyboard, keeps the recovery code, and gets the sign-in screen after a restart', async () => {
  const first = await launchApp();
  let dataDir = first.dataDir;
  try {
    const page = await first.app.firstWindow();
    await fillBusinessAndRegister(page);

    // A password that breaks the policy is caught before anything is sent.
    await typeAndTab(page, 'Nena Santos', 'nena', 'short', 'short');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert')).toHaveText('At least 8 characters');
    await expect(page.getByLabel('Password', { exact: true })).toBeFocused();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('synthetic-pass-1');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('synthetic-pass-1');
    await page.keyboard.press('Enter');

    await expect(page.getByRole('heading', { name: 'Write down your recovery code' })).toBeVisible();
    await expect(page.getByTestId('recovery-code')).toHaveText(/^[0-9A-Z]{5}(-[0-9A-Z]{5}){3}$/);
    await expect(page.getByText('away from this PC')).toBeVisible();
    await expect(page.getByTestId('recovery-done')).toBeDisabled();
    await expect(page.getByTestId('recovery-saved')).toBeFocused();
    await page.keyboard.press('Space');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('home')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Sari-Sari ni Aling Nena' })).toBeVisible();
    await expect(page.getByTestId('app-mode')).toHaveAttribute('data-mode', 'ready');
    await first.close({ keepData: true });

    // AC-105: the next start opens this store's sign-in screen and never offers setup again.
    const second = await launchApp(dataDir);
    dataDir = '';
    try {
      const again = await second.app.firstWindow();
      await expect(again.getByTestId('app-mode')).toHaveAttribute('data-mode', 'ready');
      await expect(again.getByRole('heading', { name: 'Sari-Sari ni Aling Nena' })).toBeVisible();
      await expect(again.getByTestId('sign-in')).toBeVisible();
      await expect(again.getByTestId('user-row')).toHaveCount(1);
      await expect(again.getByTestId('user-row')).toContainText('Nena Santos');
      await expect(again.getByTestId('user-row')).toContainText('Owner');
      await expect(again.getByTestId('start-setup')).toHaveCount(0);
    } finally {
      await second.close();
    }
  } finally {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('closing the app during setup keeps nothing, and setup starts again from the beginning (AC-103)', async () => {
  const first = await launchApp();
  const page = await first.app.firstWindow();
  await fillBusinessAndRegister(page);
  await typeAndTab(page, 'Half Done', 'halfdone', 'half-done-pass', 'half-done-pass');
  await first.close({ keepData: true });
  const second = await launchApp(first.dataDir);
  try {
    const again = await second.app.firstWindow();
    await expect(again.getByTestId('app-mode')).toHaveAttribute('data-mode', 'noStore');
    await expect(again.getByTestId('start-setup')).toBeFocused();
    await again.keyboard.press('Enter');
    await expect(again.getByLabel('Business name')).toHaveValue('');
  } finally {
    await second.close();
  }
});

test('the training store opens from the welcome screen with its banner and demo accounts, and is gone after a restart (AC-104)', async () => {
  const first = await launchApp();
  const page = await first.app.firstWindow();
  await expect(page.getByTestId('start-setup')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('open-training')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('training-banner')).toHaveText('TRAINING – not real sales');
  await expect(page.getByTestId('app-mode')).toHaveAttribute('data-mode', 'training');
  await expect(page.getByTestId('user-row')).toHaveCount(3);
  await expect(page.getByTestId('demo-secret')).toHaveCount(3);
  await first.close({ keepData: true });
  const second = await launchApp(first.dataDir);
  try {
    const again = await second.app.firstWindow();
    await expect(again.getByTestId('app-mode')).toHaveAttribute('data-mode', 'noStore');
    await expect(again.getByTestId('training-banner')).toHaveCount(0);
  } finally {
    await second.close();
  }
});
