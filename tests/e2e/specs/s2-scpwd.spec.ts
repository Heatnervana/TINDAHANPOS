// S2/T038 (US5): the senior/PWD discount in the real app. AC-502 in the default non-VAT store, then
// the owner switches to VAT and AC-503 shows on the receipt preview, with the ID, the name and the
// signature line. The rules are settings and unvalidated (OD-201). Synthetic data only.
import { expect, test, type Page } from '@playwright/test';
import { launchApp } from '../support/app.ts';
import { setUpStore } from '../support/setup.ts';

async function sellSoapToSenior(page: Page, total: string, cash: string, change: string) {
  const scan = page.getByTestId('scan');
  await scan.fill('soap');
  await scan.press('Enter');
  await expect(page.getByTestId('total')).toHaveText('₱112.00');
  await page.keyboard.press('F8');
  await expect(page.getByTestId('discount-dialog')).toContainText('not been checked');
  await page.getByTestId('discount-id').fill('SC-778899');
  await page.getByTestId('discount-name').fill('Test Senior Juana');
  await page.getByRole('button', { name: 'Apply discount' }).click();
  await expect(page.getByTestId('total')).toHaveText(total);
  await expect(page.getByTestId('discount-applied')).toContainText('Test Senior Juana');
  await page.keyboard.press('F9');
  await page.getByTestId('cash-received').fill(cash);
  await expect(page.getByTestId('change')).toHaveText(change);
  await page.getByTestId('complete-sale').click();
  await expect(page.getByTestId('print-state')).toHaveAttribute('data-state', 'printed');
  const receipt = page.getByTestId('receipt-preview');
  await expect(receipt).toContainText('Senior citizen discount');
  await expect(receipt).toContainText('ID no.: SC-778899');
  await expect(receipt).toContainText('Name: Test Senior Juana');
  await expect(receipt).toContainText('Signature: ____');
  await expect(receipt).toContainText('THIS IS NOT AN OFFICIAL RECEIPT OR INVOICE');
  return receipt;
}

test('senior discount: non-VAT store, then VAT store with VAT removal', async () => {
  const { app, close } = await launchApp();
  try {
    const page = await app.firstWindow();
    await setUpStore(page);
    await page.getByRole('button', { name: 'Products' }).click();
    await page.getByTestId('add-product').click();
    await page.getByTestId('product-name').fill('Test Bath Soap');
    await page.getByTestId('product-price').fill('112');
    await page.getByTestId('product-save').click();
    await expect(page.getByTestId('product-form')).toHaveCount(0);
    await page.getByRole('button', { name: 'Till' }).click();
    await page.getByTestId('float').fill('500');
    await page.getByTestId('open-shift-submit').click();

    // AC-502: non-VAT store, 20% of ₱112.00 = ₱22.40.
    let receipt = await sellSoapToSenior(page, '₱89.60', '100', '₱10.40');
    await expect(receipt).toContainText('-22.40');
    await expect(receipt).not.toContainText('VAT');
    await page.getByTestId('new-sale').click();

    // The owner makes it a VAT store (Settings → Sales and tax).
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByTestId('tax-vat').check();
    await page.getByTestId('sales-tax-save').click();
    await expect(page.getByTestId('sales-tax-form')).toContainText(/saved/i);
    await page.getByRole('button', { name: 'Till' }).click();

    // AC-503: VAT removed ₱12.00, discount 20% of ₱100.00 = ₱20.00, total ₱80.00.
    receipt = await sellSoapToSenior(page, '₱80.00', '80', '₱0.00');
    await expect(receipt).toContainText('VAT removed');
    await expect(receipt).toContainText('-12.00');
    await expect(receipt).toContainText('-20.00');
    await expect(receipt).toContainText('VAT-exempt sales (unvalidated)');
  } finally {
    await close();
  }
});
