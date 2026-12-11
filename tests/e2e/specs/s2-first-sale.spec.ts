// S2 First Sale in the real app (tasks T015, T019, T026, T034, T042: one flow over US1–US4 and US6).
// The owner adds products, opens a shift, sells by barcode, by name and by weight, pays with cash and
// GCash, sees the receipt (preview printer), reprints it, closes the shift with a blind count and
// reads the day summary. Synthetic data only.
import { expect, test } from '@playwright/test';
import { launchApp } from '../support/app.ts';
import { setUpStore } from '../support/setup.ts';

test('first sale: catalog, shift, sale, receipt, reprint, close and day summary', async () => {
  const { app, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    await setUpStore(page);
    // No shift yet: the till asks to open one.
    await expect(page.getByTestId('open-shift')).toBeVisible();

    // US1: three products.
    await page.getByRole('button', { name: 'Products' }).click();
    await expect(page.getByTestId('no-products')).toBeVisible();
    const add = async (fill: () => Promise<void>) => {
      await page.getByTestId('add-product').click();
      await fill();
      await page.getByTestId('product-save').click();
      await expect(page.getByTestId('product-form')).toHaveCount(0);
    };
    await add(async () => {
      await page.getByTestId('product-name').fill('Test Pancit Noodles');
      await page.getByTestId('product-price').fill('15');
      await page.getByTestId('product-barcodes').fill('4800000000017');
      await page.getByTestId('product-opening').fill('24');
    });
    await add(async () => {
      await page.getByTestId('product-name').fill('Test Cigarettes 20s');
      await page.getByTestId('sell-pack').check();
      await page.getByTestId('product-price').fill('180');
      await page.getByTestId('product-per-pack').fill('20');
      await page.getByTestId('product-piece-price').fill('10');
      await page.getByTestId('product-opening').fill('100');
    });
    await add(async () => {
      await page.getByTestId('product-name').fill('Test Rice');
      await page.getByTestId('sell-weighed').check();
      await page.getByTestId('product-price').fill('52');
      await page.getByTestId('product-opening').fill('25');
    });
    await expect(page.getByTestId('product-row')).toHaveCount(3);
    await expect(
      page.getByTestId('product-row').filter({ hasText: 'Cigarettes' }).getByTestId('product-stock'),
    ).toHaveText('5 packs + 0 pc');

    // US2: open a shift with ₱1,000.00.
    await page.getByRole('button', { name: 'Till' }).click();
    await page.getByTestId('float').fill('1000');
    await page.getByTestId('open-shift-submit').click();
    await expect(page.getByTestId('shift-status')).toContainText('Shift of Nena Santos');

    // US3: scan twice (one line of 2), search by name, weigh rice.
    const scan = page.getByTestId('scan');
    await expect(scan).toBeFocused();
    await scan.fill('4800000000017');
    await scan.press('Enter');
    await scan.fill('4800000000017');
    await scan.press('Enter');
    await expect(page.getByTestId('cart-line')).toHaveCount(1);
    await scan.fill('cigar');
    await scan.press('Enter');
    await expect(page.getByTestId('cart-line')).toHaveCount(2);
    await scan.fill('rice');
    await scan.press('Enter');
    await page.getByTestId('weight').fill('0.75');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('cart-line')).toHaveCount(3);
    // 2 × 15.00 + 180.00 + 0.75 × 52.00 = 249.00
    await expect(page.getByTestId('total')).toHaveText('₱249.00');
    // An unknown code keeps the cart (AC-302).
    await scan.fill('9999999999');
    await scan.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'No product found' })).toBeVisible();
    await expect(page.getByTestId('cart-line')).toHaveCount(3);
    // Clearing a full cart asks first (AC-305); "Keep the cart" is the default.
    await page.getByTestId('clear-cart').click();
    await expect(page.getByTestId('keep-cart')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('cart-line')).toHaveCount(3);

    // Pay: ₱100 by GCash, ₱200 cash → change ₱51.00.
    await page.keyboard.press('F9');
    await expect(page.getByTestId('pay-total')).toHaveText('₱249.00');
    await page.getByTestId('add-gcash').click();
    await page.getByTestId('ewallet-amount-0').fill('100');
    await page.getByTestId('ewallet-ref-0').fill('GC1234567');
    await page.getByTestId('cash-received').fill('200');
    await expect(page.getByTestId('change')).toHaveText('₱51.00');
    await page.getByTestId('complete-sale').click();

    // The result, printed to the preview printer (US4).
    await expect(page.getByTestId('sale-result')).toContainText('Sale 000001 was completed');
    await expect(page.getByTestId('result-change')).toHaveText('₱51.00');
    await expect(page.getByTestId('print-state')).toHaveAttribute('data-state', 'printed');
    const receipt = page.getByTestId('receipt-preview');
    await expect(receipt).toContainText('THIS IS NOT AN OFFICIAL RECEIPT OR INVOICE');
    await expect(receipt).toContainText('GCash GC1234567');
    await expect(receipt).not.toContainText('REPRINT');

    // A restart of the window would show this result again until it is acknowledged (FR-029).
    await page.getByTestId('new-sale').click();
    await expect(page.getByTestId('cart-empty')).toBeVisible();

    // Reprint from today's receipts.
    await page.getByTestId('open-receipts').click();
    await expect(page.getByTestId('receipt-row')).toHaveCount(1);
    await page.getByTestId('reprint-row').click();
    await page.getByRole('button', { name: 'View' }).click();
    await expect(page.getByTestId('receipt-preview')).toContainText('Sale 000001');
    await page.getByRole('button', { name: 'Back to the till' }).click();

    // US2: close with a blind count of ₱1,149.00 → expected ₱1,149.00, difference ₱0.00.
    await page.getByTestId('close-shift-open').click();
    await page.getByTestId('counted').fill('1149');
    await page.getByTestId('close-shift-submit').click();
    await expect(page.getByTestId('expected')).toHaveText('₱1,149.00');
    await expect(page.getByTestId('variance')).toHaveText('₱0.00');
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByTestId('open-shift')).toBeVisible();

    // US6: the day summary equals the sale.
    await page.getByRole('button', { name: 'Day summary' }).click();
    await expect(page.getByTestId('day-count')).toContainText('1 sale');
    await expect(page.getByTestId('day-net')).toHaveText('₱249.00');
    await expect(page.getByTestId('day-net-cash')).toHaveText('₱149.00');
    await expect(page.getByTestId('day-gcash')).toHaveText('₱100.00');

    // Stock went down: noodles 24 − 2 = 22.
    await page.getByRole('button', { name: 'Products' }).click();
    await expect(
      page.getByTestId('product-row').filter({ hasText: 'Noodles' }).getByTestId('product-stock'),
    ).toHaveText('22 pc');
  } finally {
    await close();
  }
});
