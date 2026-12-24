import { expect, test } from '@playwright/test';
import { readBarcodes } from 'zxing-wasm/reader';

test('the holder of an invoice prints a letter that the buyer can check', async ({ page, request, baseURL }) => {
  const { showcase } = await (await request.get('/api/config')).json();
  const { key } = showcase.taken as { key: string };
  await page.goto(`/notice?key=${key}`);
  const letter = page.getByRole('article', { name: 'Notice of assignment' });
  await expect(letter).toContainText('TEST, no money is owed');
  await expect(letter).toContainText('names the account that holds this invoice');
  const { record } = await (await request.get(`/api/records/${key}`)).json();
  await expect(letter).toContainText(record.owner);

  await page.getByLabel('The seller’s name').fill('Asha Weaving Works');
  await page.getByLabel('Invoice number').fill('AW/2026/0417');
  await expect(letter).toContainText('Asha Weaving Works has sold us this invoice.');
  await expect(letter).toContainText('AW/2026/0417');

  // On paper only the letter is left, and its code opens the page for paying this invoice.
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('banner')).toBeHidden();
  await expect(page.getByLabel('Invoice number')).toBeHidden();
  const code = page.getByAltText('QR code that opens the page for paying this invoice');
  await expect(code).toBeVisible();
  const [read] = await readBarcodes(await code.screenshot({ scale: 'device' }));
  expect(read?.text).toBe(`${new URL(baseURL!).origin}/buyer?key=${key}`);
});

test('no letter for an invoice that nobody holds', async ({ page }) => {
  await page.goto('/notice');
  await expect(page.getByText('Open this page from an invoice you hold')).toBeVisible();
  await page.goto(`/notice?key=${'0'.repeat(64)}`);
  await expect(page.getByText('This invoice is not in the register.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Notice of assignment' })).toBeHidden();
});
