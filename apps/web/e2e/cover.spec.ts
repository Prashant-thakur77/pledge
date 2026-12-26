import { expect, test } from '@playwright/test';
import { addPasskeyDevice, loseAnswer, testKey } from './devices';

// The invoice falls due three minutes after it is made.
test('a financier insures an invoice, the buyer is late, and the claim pays; an underwriter puts money in and takes it out', async ({
  page,
  request,
}) => {
  const config = await (await request.get('/api/config')).json();
  test.skip(!config.cover || !config.demo, 'No cover pool on this network.');
  test.setTimeout(600_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await addPasskeyDevice(page);

  await page.goto('/factor');
  await page.getByRole('button', { name: 'Create a passkey account' }).click();
  await expect(page.getByText('25.00 USDC')).toBeVisible();
  await page.getByRole('button', { name: 'Get an invoice due in 3 minutes, to try a claim' }).click();
  const made = page.getByRole('status').filter({ hasText: 'is on offer above' });
  await expect(made).toBeVisible();
  const key = new URL((await made.getByRole('link').getAttribute('href'))!, 'http://x').searchParams.get('key')!;

  const offer = page
    .locator('section[aria-labelledby=queue]')
    .getByRole('article')
    .filter({ has: page.locator(`a[href$="${key}"]`) });
  await offer.getByRole('button', { name: 'Take it and pay' }).click();
  await expect(page.getByText(/^Yours\. .* USDC went to the seller/)).toBeVisible();

  const held = page
    .locator('section[aria-labelledby=held]')
    .getByRole('article')
    .filter({ has: page.locator(`a[href$="${key}"]`) });
  await expect(
    held.getByText(/^Insure it: the pool pays up to .* USDC of your advance if the buyer does not pay/),
  ).toBeVisible();
  await held.getByRole('button', { name: 'Insure it' }).click();
  await expect(page.getByText(/^Insured for .* USDC\./)).toBeVisible();
  await expect(held.getByText(/A claim opens in/)).toBeVisible();

  // Meanwhile, the same visitor underwrites: puts money into the pool and takes it out again.
  const pool = page.locator('section[aria-labelledby=underwrite]');
  await pool.getByLabel('Amount in USDC').fill('2');
  await pool.getByRole('button', { name: 'Put it in' }).click();
  await expect(pool.getByText('Put 2.00 USDC into the cover pool.')).toBeVisible();
  await pool.getByRole('button', { name: 'Take out what is free' }).click();
  await expect(pool.getByText(/^Took out .* USDC\./)).toBeVisible();

  // The due date and the pool's waiting time pass.
  await expect(held.getByText(/^The buyer is late\. You can claim until /)).toBeVisible({ timeout: 300_000 });
  await held.getByRole('button', { name: 'Claim the cover' }).click();
  await expect(
    page.getByText(/^Claimed\. .* USDC came to your account, and the pool now holds the invoice/),
  ).toBeVisible();

  await page.goto(`/explorer?key=${key}`);
  await expect(
    page.locator('section[aria-labelledby=payment-record]').getByText(/^The pool paid .* USDC to/),
  ).toBeVisible();
  expect(problems).toEqual([]);
});

test('whoever is handed an insured invoice can end the old cover and buy their own', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  const config = await (await request.get('/api/config')).json();
  test.skip(!config.cover || !config.demo, 'No cover pool on this network.');
  test.setTimeout(240_000);
  const { key } = await (await request.post('/api/demo/offer', { data: {} })).json();
  const line = (at: typeof page, part: string) =>
    at
      .locator(`section[aria-labelledby=${part}]`)
      .getByRole('article')
      .filter({ has: at.locator(`a[href$="${key}"]`) });
  const next = await (await browser.newContext({ baseURL })).newPage();
  await next.goto('/factor');
  const heir = await testKey(next);
  await expect(next.getByText('25.00 USDC')).toBeVisible();

  await page.goto(`/factor?key=${key}`);
  await testKey(page);
  await expect(page.getByText('25.00 USDC')).toBeVisible();
  await line(page, 'queue').getByRole('button', { name: 'Take it and pay' }).click();
  const held = line(page, 'held');
  await held.getByRole('button', { name: 'Insure it' }).click();
  await expect(held.getByText(/^Insured: the pool pays up to/)).toBeVisible();
  await held.getByText('Sell, split or close this position').click();
  await held.getByLabel('New owner’s account').fill(heir);
  await held.getByRole('button', { name: 'Transfer it' }).click();
  await expect(page.getByText(/^Handed over to /)).toBeVisible();

  const theirs = line(next, 'held');
  await expect(theirs.getByText(/^The holder before you insured this invoice/)).toBeVisible({ timeout: 40_000 });
  // The answer gets lost, so the page has to find out by itself that the old cover is over.
  await loseAnswer(next, 'end');
  await theirs.getByRole('button', { name: 'End the old cover' }).click();
  await theirs.getByRole('button', { name: 'Insure it' }).click({ timeout: 90_000 });
  await expect(theirs.getByText(/^Insured: the pool pays up to/)).toBeVisible();
  await next.context().close();
});

test('an underwriter whose answer was lost sees that the money went in', async ({ page, request }) => {
  const config = await (await request.get('/api/config')).json();
  test.skip(!config.cover, 'No cover pool on this network.');
  await page.goto('/factor');
  await testKey(page);
  await expect(page.getByText('25.00 USDC')).toBeVisible();
  const pool = page.locator('section[aria-labelledby=underwrite]');
  await expect(pool.getByText('0.00 USDC').first()).toBeVisible();
  await pool.getByLabel('Amount in USDC').fill('2');
  await loseAnswer(page, 'deposit');
  await pool.getByRole('button', { name: 'Put it in' }).click();
  await expect(pool.getByText(/Look at your balance before you press again/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('23.00 USDC')).toBeVisible();
  await page.unroute('**/api/relay');
  await pool.getByRole('button', { name: 'Take out what is free' }).click();
  await expect(pool.getByText(/^Took out .* USDC\./)).toBeVisible();
});
