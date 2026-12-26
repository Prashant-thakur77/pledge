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

test('the app still hands the seller the rest when somebody else pays the invoice first', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const { lenders } = (await (await page.request.get('/api/config')).json()) as { lenders: { shared: [string] } };
  await page.goto('/twice');
  await page.getByRole('button', { name: 'Get an invoice' }).click();
  for (const step of [1, 2]) {
    await page.getByRole('button', { name: 'Sell it to App A' }).click({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Sell it to App B too' }).click({ timeout: 60_000 });
    await expect(page.getByText(step === 1 ? /^You were paid twice/ : 'You were paid once.')).toBeVisible({
      timeout: 60_000,
    });
  }

  // The invoice stands among the test invoices that anyone may pay. The money goes to App A, and nobody is told.
  const mine = async () => {
    const list = await page.request.get(`/api/records?owner=${lenders.shared[0]}&limit=1&status=1`);
    return ((await list.json()) as { records: { key: string; owed: string; advance: string }[] }).records[0];
  };
  // The list can be a few seconds behind the ledger.
  await expect.poll(mine, { timeout: 30_000 }).toBeTruthy();
  const { key, owed, advance } = (await mine())!;
  const other = await (await browser.newContext()).newPage();
  await other.goto(`/buyer?key=${key}`);
  await other.getByRole('button', { name: 'Use a throwaway test key' }).click();
  await expect(other.getByText('25.00 USDC')).toBeVisible({ timeout: 60_000 });
  const line = other.getByRole('article').filter({ has: other.locator(`a[href$="${key}"]`) });
  await line.getByRole('button', { name: 'Pay the owner' }).click();
  await expect(other.getByText(/^Paid [\d.]+ USDC to the owner of the invoice\./)).toBeVisible({ timeout: 60_000 });

  await page.getByRole('button', { name: 'Pay it as the buyer' }).click();
  await expect(page.getByText('The rest, to you')).toBeVisible({ timeout: 90_000 });
  const figure = async (name: string) =>
    Number(
      /[-\d.]+/.exec(
        await page.locator('dt', { hasText: name }).locator('xpath=following-sibling::dd[1]').innerText(),
      )![0],
    );
  const rest = (Number(owed) - Number(advance)) / 1e7;
  expect(await figure('The rest, to you')).toBeCloseTo(rest, 2);
  expect(await figure('fee so far')).toBeGreaterThanOrEqual(0);
});
