import { type Page, expect, test } from '@playwright/test';

/** Gives the browser a passkey device that approves everything. */
async function addPasskeyDevice(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
}

// Runs where a cover pool is deployed, which is testnet. The invoice falls due three minutes after it is made.
test('a financier insures an invoice, the buyer is late, and the claim pays; an underwriter puts money in and takes it out', async ({ page, request }) => {
  const config = await (await request.get('/api/config')).json();
  test.skip(!config.cover || !config.demo, 'No cover pool on this network.');
  test.setTimeout(600_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await addPasskeyDevice(page);

  await page.goto('/factor');
  await page.getByRole('button', { name: 'Create a passkey account' }).click();
  await page.getByRole('button', { name: 'Get 25 test USDC' }).click();
  await expect(page.getByText('25.00 USDC')).toBeVisible();
  await page.getByRole('button', { name: 'Get an invoice due in 3 minutes, to try a claim' }).click();
  const made = page.getByRole('status').filter({ hasText: 'is on offer above' });
  await expect(made).toBeVisible();
  const key = new URL((await made.getByRole('link').getAttribute('href'))!, 'http://x').searchParams.get('key')!;

  const offer = page.locator('section[aria-labelledby=queue]').getByRole('article').filter({ has: page.locator(`a[href$="${key}"]`) });
  await offer.getByRole('button', { name: 'Take it and pay' }).click();
  await expect(page.getByText(/^Yours\. .* USDC went to the seller/)).toBeVisible();

  const held = page.locator('section[aria-labelledby=held]').getByRole('article').filter({ has: page.locator(`a[href$="${key}"]`) });
  await expect(held.getByText(/^Insure it: the pool pays up to .* USDC if the buyer does not pay/)).toBeVisible();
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
  await expect(held.getByText('The buyer is late. You can claim now.')).toBeVisible({ timeout: 300_000 });
  await held.getByRole('button', { name: 'Claim the cover' }).click();
  await expect(page.getByText(/^Claimed\. .* USDC came to your account, and the pool now holds the invoice/)).toBeVisible();

  await page.goto(`/explorer?key=${key}`);
  await expect(page.locator('section[aria-labelledby=payment-record]').getByText(/^The pool paid .* USDC to/)).toBeVisible();
  expect(problems).toEqual([]);
});
