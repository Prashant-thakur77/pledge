import { expect, test } from '@playwright/test';

test('one visitor sells an invoice twice to apps with their own lists, and once to apps that ask the register', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/twice');
  await page.getByRole('button', { name: 'Get an invoice' }).click();

  const without = (app: string) => page.getByRole('group', { name: `${app}, without the register` });
  const having = (app: string) => page.getByRole('group', { name: `${app}, with the register` });
  await expect(page.getByRole('button', { name: 'Sell it to App A' })).toBeFocused();
  const money = without('App A').getByRole('definition').first();
  await expect(money).toHaveText(/^[\d.,]+ USDC$/);
  const before = await money.textContent();
  await page.getByRole('button', { name: 'Sell it to App A' }).click();
  await expect(without('App A').getByText('Paid you')).toBeVisible();
  // The app's money goes down in the same moment, not some seconds later.
  await expect(money).not.toHaveText(before!, { timeout: 400 });
  await page.getByRole('button', { name: 'Sell it to App B too' }).click();
  await expect(without('App B').getByText('Paid you again')).toBeVisible();
  await expect(page.getByText(/^You were paid twice: \d+\.\d{3} USDC for one invoice\.$/)).toBeVisible();

  await page.getByRole('button', { name: 'Sell it to App A' }).click();
  await expect(having('App A').getByText('Paid you')).toBeVisible();
  await page.getByRole('button', { name: 'Sell it to App B too' }).click();
  await expect(having('App B').getByText('Another financier already owns this invoice.')).toBeVisible();
  await expect(having('App B')).toContainText('App A has it');
  await expect(page.getByText('You were paid once.')).toBeVisible();
  // The visitor's own refusal goes onto the ledger, while the page goes on.
  await expect(having('App B').getByText(/It failed on the ledger, where anyone can look it up/)).toBeVisible();

  await page.getByRole('button', { name: 'Pay it as the buyer' }).click();
  await expect(page.getByText('The rest, to you')).toBeVisible();
  await expect(page.getByRole('link', { name: 'See its record' })).toBeVisible();
  const end = page.getByRole('region', { name: 'What the two apps paid you for one invoice' });
  const [without$, having$] = (await end.locator('.figure').allTextContents()).map((t) => Number(/[\d.]+/.exec(t)![0]));
  // What the reader sees adds up: two equal payments without the register, one with it.
  expect(without$).toBeCloseTo(2 * having$!, 2);
  expect(problems).toEqual([]);

  // The same browser can go round again without a new account.
  await page.getByRole('button', { name: 'Start again' }).click();
  await expect(page.getByRole('button', { name: 'Get an invoice' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Get an invoice' })).toBeInViewport();
});
