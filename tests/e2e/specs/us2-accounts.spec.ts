// T038: US2 in the real app, keyboard only: the owner creates a cashier, the cashier signs in with a
// PIN, Ctrl+L locks, another user takes over from the lock screen (AC-201, AC-203, AC-204), and a
// service restart signs everyone out with the restart notice (AC-207).
import { expect, test, type Locator, type Page } from '@playwright/test';
import { launchApp, servicePid } from '../support/app.ts';

const STORE = 'Sari-Sari ni Aling Nena';
const OWNER_PASSWORD = 'synthetic-pass-1';

/** Presses Tab until `target` has focus: proves it is reachable by keyboard, in tab order. */
async function tabTo(page: Page, target: Locator, max = 25): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

/** First-run setup by keyboard; afterwards the owner is signed in (AC-102). */
async function setUpStore(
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

test('owner adds a cashier; PIN sign-in, Ctrl+L lock, unlock and switch user, all by keyboard', async () => {
  const { app, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    await setUpStore(page);

    // AC-201: the owner adds a cashier.
    await tabTo(page, page.getByRole('button', { name: 'People' }));
    await page.keyboard.press('Enter');
    await tabTo(page, page.getByTestId('add-user'));
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
    for (const value of ['Cris Cashier', 'cris']) {
      await page.keyboard.type(value);
      await page.keyboard.press('Tab');
    }
    await expect(page.getByLabel('Role')).toBeFocused(); // stays "Cashier"
    await page.keyboard.press('Tab');
    await page.keyboard.type('2580');
    await page.keyboard.press('Tab');
    await page.keyboard.type('2580');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('users-done')).toHaveText('Cris Cashier can now sign in.');
    await expect(page.getByTestId('person-row')).toHaveCount(2);

    // AC-203: Ctrl+L locks and hides business data.
    await page.keyboard.press('Control+L');
    await expect(page.getByRole('heading', { name: 'Screen locked' })).toBeVisible();
    await expect(page.getByText(STORE)).toHaveCount(0);
    await expect(page.getByTestId('person-row')).toHaveCount(0);
    await expect(page.getByTestId('secret')).toBeFocused();

    // Switch user from the lock screen: the cashier signs in with the PIN, by keyboard.
    await tabTo(page, page.getByTestId('switch-user'));
    await page.keyboard.press('Enter');
    await tabTo(page, page.getByTestId('user-row').filter({ hasText: 'Cris Cashier' }));
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('PIN for Cris Cashier')).toBeFocused();
    await page.keyboard.type('1111'); // wrong first
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert')).toHaveText('That PIN or password is not right. Try again.');
    await expect(page.getByLabel('PIN for Cris Cashier')).toBeFocused();
    await page.keyboard.type('2580');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('signed-in-as')).toHaveText('Cris Cashier · Cashier');
    await expect(page.getByTestId('home')).toBeVisible();
    await expect(page.getByRole('button', { name: 'People' })).toHaveCount(0); // not for cashiers

    // Lock and unlock as the same person.
    await page.keyboard.press('Control+L');
    await expect(page.getByLabel('PIN for Cris Cashier')).toBeFocused();
    await page.keyboard.type('2580');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('home')).toBeVisible();

    // Sign out, then the owner signs in from the list with the password.
    await tabTo(page, page.getByTestId('sign-out'));
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('sign-in')).toBeVisible();
    await tabTo(page, page.getByTestId('user-row').filter({ hasText: 'Nena Santos' }));
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('Password for Nena Santos')).toBeFocused();
    await page.keyboard.type(OWNER_PASSWORD);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('signed-in-as')).toHaveText('Nena Santos · Owner');
  } finally {
    await close();
  }
});

test('a service restart ends the session and says so (AC-207)', async () => {
  const { app, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    await setUpStore(page);
    const pid = await servicePid(app);
    expect(pid).not.toBeNull();
    process.kill(pid ?? 0);
    await expect(page.getByTestId('session-notice')).toHaveText(
      'The system restarted. Please sign in again.',
      { timeout: 15_000 },
    );
    await expect(page.getByTestId('sign-in')).toBeVisible();
    await expect(page.getByTestId('user-row')).toHaveCount(1); // committed data is still there
  } finally {
    await close();
  }
});

test('the owner changes the business name and the idle lock in Settings (T042c)', async () => {
  const { app, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    await setUpStore(page);
    await tabTo(page, page.getByRole('button', { name: 'Settings' }));
    await page.keyboard.press('Enter');
    const name = page.getByLabel('Business name');
    await expect(name).toHaveValue(STORE);
    await tabTo(page, name);
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Aling Nena Store');
    await page.keyboard.press('Enter');
    await expect(page.getByText('Business details saved.')).toBeVisible();
    await tabTo(page, page.getByTestId('idle-minutes'));
    await page.keyboard.press('Control+A');
    await page.keyboard.type('10');
    await page.keyboard.press('Enter');
    await expect(page.getByText('The screen now locks after 10 idle minutes.')).toBeVisible();
    await expect(page.getByTestId('idle-minutes')).toHaveValue('10');
    await tabTo(page, page.getByRole('button', { name: 'Home' }));
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Aling Nena Store' })).toBeVisible();
  } finally {
    await close();
  }
});

test('locking hides the one-time recovery code, and unlocking shows it again (review 3)', async () => {
  const { app, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    await setUpStore(page, async (p) => {
      const code = await p.getByTestId('recovery-code').textContent();
      await expect(p.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
      await p.keyboard.press('Control+L');
      await expect(p.getByRole('heading', { name: 'Screen locked' })).toBeVisible();
      await expect(p.getByTestId('recovery-code')).toHaveCount(0);
      await expect(p.getByLabel('Password for Nena Santos')).toBeFocused();
      await p.keyboard.type(OWNER_PASSWORD);
      await p.keyboard.press('Enter');
      await expect(p.getByTestId('recovery-code')).toHaveText(code ?? '');
      await p.getByTestId('recovery-saved').focus();
    });
  } finally {
    await close();
  }
});

test('an owner who makes themselves a manager gets the manager menus at once (review 7)', async () => {
  const { app, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    await setUpStore(page);
    await page.getByRole('button', { name: 'People' }).click();
    // A second owner first: the store must keep one (AC-206).
    await page.getByTestId('add-user').click();
    await page.getByLabel('Name', { exact: true }).fill('Lito Santos');
    await page.getByLabel('Username').fill('lito');
    await page.getByLabel('Role').selectOption('owner');
    await page.getByLabel('Password (at least 8 characters)').fill('synthetic-pass-2');
    await page.getByLabel('Type the password again').fill('synthetic-pass-2');
    await page.getByTestId('add-user-submit').click();
    await expect(page.getByTestId('users-done')).toHaveText('Lito Santos can now sign in.');
    await page
      .getByTestId('person-row')
      .filter({ hasText: 'Nena Santos' })
      .getByRole('button', { name: 'Edit' })
      .click();
    await page.getByLabel('Role').selectOption('manager');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByTestId('signed-in-as')).toHaveText('Nena Santos · Manager');
    await expect(page.getByRole('heading', { name: 'Cashier PINs' })).toBeVisible();
    await expect(page.getByTestId('add-user')).toHaveCount(0);
  } finally {
    await close();
  }
});
