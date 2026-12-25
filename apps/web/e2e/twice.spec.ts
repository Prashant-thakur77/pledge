import { expect, test } from '@playwright/test';

test('one visitor sells an invoice twice to apps with their own lists, and once to apps that ask the register', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/twice');
  await page.getByRole('button', { name: 'Get an invoice' }).click();

  const without = (app: string) => page.getByRole('group', { name: `${app}, without the register` });
  const having = (app: string) => page.getByRole('group', { name: `${app}, with the register` });
  await expect(page.getByRole('button', { name: 'Sell it to App A' })).toBeFocused();
  await page.getByRole('button', { name: 'Sell it to App A' }).click();
  await expect(without('App A').getByText('Paid you')).toBeVisible();
  await page.getByRole('button', { name: 'Sell it to App B too' }).click();
  await expect(without('App B').getByText('Paid you again')).toBeVisible();
  await expect(page.getByText(/^You were paid twice: \d+\.\d\d USDC for one invoice\.$/)).toBeVisible();

  await page.getByRole('button', { name: 'Sell it to App A' }).click();
  await expect(having('App A').getByText('Paid you')).toBeVisible();
  await page.getByRole('button', { name: 'Sell it to App B too' }).click();
  await expect(having('App B').getByText('Another financier already owns this invoice.')).toBeVisible();
  await expect(having('App B')).toContainText('App A has it');
  await expect(page.getByText('You were paid once.')).toBeVisible();

  await page.getByRole('button', { name: 'Pay it as the buyer' }).click();
  await expect(page.getByText('The rest, to you')).toBeVisible();
  await expect(page.getByRole('link', { name: 'See its record' })).toBeVisible();
  expect(problems).toEqual([]);

  // The same browser can go round again without a new account.
  await page.getByRole('button', { name: 'Start again' }).click();
  await expect(page.getByRole('button', { name: 'Get an invoice' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Get an invoice' })).toBeInViewport();
});
