import { expect, test } from '@playwright/test';

test('one visitor plays every part, and the second sale is refused', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/try');
  const slip = page.locator('aside[aria-labelledby=slip]');
  await expect(slip).toContainText('Not registered');

  await page.getByRole('button', { name: 'Make and register an invoice' }).click();
  await expect(page.getByText(/^Offered to every financier/)).toBeVisible();
  await expect(slip.getByText('Free', { exact: true })).toBeVisible();
  // A keyboard stays on the steps, although the button it pressed is gone.
  await expect(page.getByRole('button', { name: 'Finance it as Financier A' })).toBeFocused();

  await page.getByRole('button', { name: 'Finance it as Financier A' }).click();
  await expect(page.getByText(/USDC went to the seller, and the record now names Financier A/)).toBeVisible();
  await expect(slip.getByText('Financed', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Finance it again as Financier B' }).click();
  await expect(page.getByText('Another financier already owns this invoice.')).toBeVisible();
  // The visitor's own refusal goes onto the ledger, while the page goes on.
  await expect(page.getByText(/It failed on the ledger, where anyone can look it up/)).toBeVisible();

  await page.getByRole('button', { name: 'Pay it as the buyer' }).click();
  await expect(page.getByRole('heading', { name: 'That was the whole register' })).toBeFocused();
  await expect(page.getByText(/^5 transactions and one refusal in \d+ seconds\./)).toBeVisible();
  await expect(slip.getByText('Paid', { exact: true })).toBeVisible();
  await expect(slip).toContainText('0.00 USDC');
  expect(problems).toEqual([]);

  // The same browser can go round again without new accounts.
  await page.getByRole('button', { name: 'Start again' }).click();
  await expect(page.getByRole('button', { name: 'Make and register an invoice' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Make and register an invoice' })).toBeInViewport();
});
