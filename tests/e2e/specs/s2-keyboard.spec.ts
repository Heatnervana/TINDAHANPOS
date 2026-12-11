// S2/T045 (FR-061): an accessibility smoke test of the till. A whole sale by keyboard only (open the
// shift, scan, F9, cash, Enter, new sale), focus is visible where the keyboard lands, and every
// control on the till has an accessible name. Synthetic data only. Not a full WCAG audit.
import { expect, test, type Page } from '@playwright/test';
import { launchApp } from '../support/app.ts';
import { setUpStore } from '../support/setup.ts';

/** Controls without an accessible name (label, aria-label, aria-labelledby or text). */
async function unnamed(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('main button, main input, main select, main textarea')]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .filter((el) => {
        const e = el as HTMLInputElement;
        if (e.getAttribute('aria-label')?.trim()) return false;
        if (e.getAttribute('aria-labelledby')) return false;
        if (e.labels && e.labels.length > 0) return false;
        if (el.tagName === 'BUTTON' && el.textContent?.trim()) return false;
        return true;
      })
      .map((el) => el.outerHTML.slice(0, 120)),
  );
}

/** The focused element matches :focus-visible and draws an outline or a ring. */
async function focusShows(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return 'nothing focused';
    if (!el.matches(':focus-visible')) return `not focus-visible: ${el.outerHTML.slice(0, 80)}`;
    const s = getComputedStyle(el);
    const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0;
    const ring = s.boxShadow !== 'none';
    return outline || ring ? 'ok' : `no outline or ring: ${el.outerHTML.slice(0, 80)}`;
  });
}

test('a keyboard-only sale with visible focus and named controls', async () => {
  const { app, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    await setUpStore(page);
    await page.getByRole('button', { name: 'Products' }).click();
    await page.getByTestId('add-product').click();
    await page.getByTestId('product-name').fill('Test Pancit Noodles');
    await page.getByTestId('product-price').fill('15');
    await page.getByTestId('product-barcodes').fill('4800000000017');
    await page.getByTestId('product-save').click();
    await expect(page.getByTestId('product-form')).toHaveCount(0);
    await page.getByRole('button', { name: 'Till' }).click();

    // From here on: keyboard only.
    await expect(page.getByTestId('float')).toBeFocused();
    expect(await unnamed(page)).toEqual([]);
    await page.keyboard.type('500');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('scan')).toBeFocused();
    expect(await focusShows(page)).toBe('ok');
    expect(await unnamed(page)).toEqual([]);

    await page.keyboard.type('4800000000017');
    await page.keyboard.press('Enter');
    await page.keyboard.type('4800000000017');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('total')).toHaveText('₱30.00');
    expect(await unnamed(page)).toEqual([]);

    await page.keyboard.press('F9');
    await expect(page.getByTestId('cash-received')).toBeFocused();
    expect(await focusShows(page)).toBe('ok');
    expect(await unnamed(page)).toEqual([]);
    await page.keyboard.type('50');
    await expect(page.getByTestId('change')).toHaveText('₱20.00');
    await page.keyboard.press('Enter');

    await expect(page.getByTestId('sale-result')).toContainText('Sale 000001 was completed');
    await expect(page.getByTestId('new-sale')).toBeFocused();
    expect(await focusShows(page)).toBe('ok');
    expect(await unnamed(page)).toEqual([]);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('cart-empty')).toBeVisible();
    await expect(page.getByTestId('scan')).toBeFocused();

    // Tab reaches the till's controls in order and each shows its focus.
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab');
      expect(await focusShows(page)).toBe('ok');
    }
  } finally {
    await close();
  }
});
