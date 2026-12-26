import { type Page, expect, test } from '@playwright/test';
import { Keypair } from '@stellar/stellar-sdk';
import { toLedger } from './devices';

/** Fails the test if a page logs an error. */
function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  return problems;
}

test('a depositor puts test USDC into the vault and takes it out', async ({ page }) => {
  const problems = watch(page);
  await page.goto('/market');
  const panel = page.locator('section[aria-labelledby=try-vault]');
  await expect(panel.getByRole('definition').filter({ hasText: 'USDC that one share pays out now' })).toBeVisible();
  await panel.getByRole('button', { name: 'Use a throwaway test key' }).click();
  await expect(panel.getByText('25.00 USDC')).toBeVisible();
  await panel.getByLabel('USDC to put in').fill('5');
  await panel.getByRole('button', { name: 'Deposit' }).click();
  await expect(panel.getByText(/^In\. You received [\d.,]+ shares\.$/)).toBeVisible();
  await panel.getByRole('button', { name: 'Take all of it out' }).click();
  await expect(panel.getByText(/^Out\. [\d.,]+ USDC went back to your account\.$/)).toBeVisible();
  expect(problems).toEqual([]);
});

test('a depositor whose answer was lost sees where the money is', async ({ page }) => {
  await page.goto('/market');
  const panel = page.locator('section[aria-labelledby=try-vault]');
  const shares = panel.locator('p', { hasText: 'Your shares' }).locator('xpath=following-sibling::p[1]');
  // Not knowing is not the same as having none.
  const silent = await toLedger(page);
  await panel.getByRole('button', { name: 'Use a throwaway test key' }).click();
  await expect(panel.getByText('25.00 USDC')).toBeVisible();
  await page.route(silent, (r) => r.abort());
  await page.reload();
  await expect(shares).toHaveText('…');
  await expect(
    panel.getByText('The vault does not answer at the moment. This page keeps asking.').first(),
  ).toBeVisible();
  await page.unroute(silent);
  await expect(shares).toHaveText('0.0000');

  await page.route('**/api/relay', async (r) => {
    expect(await (await r.fetch()).json()).toMatchObject({ success: true });
    await r.abort();
  });
  await panel.getByLabel('USDC to put in').fill('5');
  await panel.getByRole('button', { name: 'Deposit' }).click();
  await expect(panel.getByText(/Look at your balance before you press again/)).toBeVisible({ timeout: 60_000 });
  await expect(panel.getByText('20.00 USDC')).toBeVisible();
  await expect(shares).not.toHaveText('0.0000');
  await page.unroute('**/api/relay');
  await panel.getByRole('button', { name: 'Take all of it out' }).click();
  await expect(panel.getByText(/^Out\. [\d.,]+ USDC went back to your account\.$/)).toBeVisible();
});

test('a seller offers an invoice to the vault, and the vault finances it', async ({ page }) => {
  await page.goto('/seller');
  await page.getByRole('button', { name: 'Use a throwaway test key' }).click();
  await page.getByRole('button', { name: 'Make a test invoice' }).click();
  await expect(page.getByText('TEST key, not a government')).toBeVisible();
  await page.getByRole('button', { name: 'Register invoice' }).click();
  await expect(page.getByText('Registered. The invoice is in your list below')).toBeVisible();
  const line = page.getByRole('article').first();
  await line.getByRole('button', { name: 'Offer it to the vault' }).click();
  await expect(line.getByText('On offer to the vault only.')).toBeVisible();
  await expect(page.getByText('0.00 USDC', { exact: true })).toBeVisible();
  await line.getByRole('button', { name: 'Have the vault finance it' }).click();
  await expect(page.getByText(/^The vault paid you [\d.,]+ USDC for invoice/)).toBeVisible();
  await expect(page.getByText('0.00 USDC', { exact: true })).toHaveCount(0);
  await expect(line.getByText('Financed', { exact: true })).toBeVisible();
});

test('a seller offers an invoice to one contract only, as a developer trying a contract of their own would', async ({
  page,
  request,
}) => {
  const { registry } = await (await request.get('/api/config')).json();
  await page.goto('/seller');
  await page.getByRole('button', { name: 'Use a throwaway test key' }).click();
  await page.getByRole('button', { name: 'Make a test invoice' }).click();
  await page.getByRole('button', { name: 'Register invoice' }).click();
  await expect(page.getByText('Registered. The invoice is in your list below')).toBeVisible();
  const line = page.getByRole('article').first();
  await line.getByText('Offer it to one account or contract').click();
  const offer = line.getByRole('button', { name: 'Offer it to this one' });
  await line
    .getByLabel('Address of the financier, or of your own contract')
    .fill(`${registry.slice(0, -1)}${registry.endsWith('A') ? 'B' : 'A'}`);
  await expect(offer).toBeDisabled();
  await line.getByLabel('Address of the financier, or of your own contract').fill(registry);
  await offer.click();
  await expect(line.getByText(/^On offer to .* only\.$/)).toBeVisible();
  // It is still so for the next visit, when only the ledger knows.
  await page.reload();
  await expect(line.getByText(/^On offer to .* only\.$/)).toBeVisible();
  // Nobody else could take it, so a financier does not see it among the offers.
  const record = (await line.getByRole('link', { name: /open the record$/ }).getAttribute('href'))!;
  await page.goto(record.replace('/explorer', '/factor'));
  await page.getByRole('button', { name: 'Use a throwaway test key' }).click();
  const queue = page.locator('section[aria-labelledby=queue]');
  await expect(queue.getByText(/^Not listed: /)).toBeVisible();
  await expect(queue.locator(`a[href="${record}"]`)).toHaveCount(0);
});

test('a financier takes an invoice that was offered to them alone, and pays the seller by bank', async ({
  page,
  request,
}) => {
  const problems = watch(page);
  await page.goto('/factor');
  await page.getByRole('button', { name: 'Use a throwaway test key' }).click();
  await expect(page.getByText('25.00 USDC')).toBeVisible();
  const queue = page.locator('section[aria-labelledby=queue]');
  const ask = queue.getByRole('button', { name: 'Ask the demo seller for one' });
  if (await ask.isVisible()) await ask.click();
  const first = queue.getByRole('article').first();
  await first.getByText('Pay the seller by bank instead').click();
  await first.getByRole('button', { name: 'Have the demo seller offer you one' }).click();
  const mine = queue
    .getByRole('article')
    .filter({ has: page.getByRole('button', { name: 'Take it, and pay by bank' }) });
  await expect(mine).toBeVisible();
  const record = (await mine.getByRole('link', { name: /open the record$/ }).getAttribute('href'))!;
  await mine.getByRole('button', { name: 'Take it, and pay by bank' }).click();
  await expect(queue.getByText(/^Yours, and nobody else can take it\. No money moved here/)).toBeVisible();
  await expect(page.getByText('25.00 USDC')).toBeVisible();
  await queue.getByRole('button', { name: 'Try to finance it again' }).click();
  await expect(queue.getByText(/^Refused\. /)).toBeVisible();
  const { cover } = await (await request.get('/api/config')).json();
  // The pool insures an advance, and the register saw none.
  if (cover)
    await expect(
      page.locator('section[aria-labelledby=held]').getByText(/^No cover on this one\. The pool insures an advance/),
    ).toBeVisible();
  await page.goto(record);
  await expect(page.getByText('The financier, not through this register')).toBeVisible();
  expect(problems.filter((p) => !p.includes('422'))).toEqual([]);
});

test('a financier splits a held invoice into notes, is refused early and redeems all of them once the buyer pays', async ({
  page,
  browser,
}) => {
  await page.goto('/factor');
  await page.getByRole('button', { name: 'Use a throwaway test key' }).click();
  await expect(page.getByText('25.00 USDC')).toBeVisible();
  const queue = page.locator('section[aria-labelledby=queue]');
  const ask = queue.getByRole('button', { name: 'Ask the demo seller for one' });
  if (await ask.isVisible()) await ask.click();
  const offer = queue.getByRole('article').first();
  await offer.getByRole('button', { name: 'Take it and pay' }).click();
  await expect(page.getByText(/^Yours\. .* USDC went to the seller/)).toBeVisible();
  const held = page.locator('section[aria-labelledby=held]').getByRole('article').first();
  await held.getByText('Sell, split or close this position').click();
  // An owner who cannot be paid would leave the buyer with a debt that nobody can settle.
  const to = held.getByLabel('New owner’s account');
  await to.fill('GAAA');
  await expect(held.getByText('This address is too short.')).toBeVisible();
  await to.fill(Keypair.random().publicKey());
  await held.getByRole('button', { name: 'Transfer it' }).click();
  await expect(held.getByRole('alert')).toHaveText(
    'That account cannot receive USDC, so the buyer could never pay it. Nothing was sent.',
  );
  await held.getByRole('button', { name: 'Split it into notes' }).click();
  await expect(page.getByText(/^Split into notes, one for each USDC still owed\./)).toBeVisible();
  // Nothing is left to press on what was split, also before the index knows.
  await expect(held).toHaveCount(0, { timeout: 1_000 });
  const notes = page.locator('section[aria-labelledby=notes]');
  const note = notes.getByRole('article').first();
  await expect(note.getByText(/^You hold [\d.,]+ of [\d.,]+ notes\./)).toBeVisible();
  await note.getByRole('button', { name: 'Redeem' }).click();
  await expect(note.getByRole('alert')).toHaveText(/Notes pay out once the invoice is paid or closed/);

  const key = new URL((await note.getByRole('link').first().getAttribute('href'))!, 'http://x').searchParams.get(
    'key',
  )!;
  const buyer = await (await browser.newContext()).newPage();
  await buyer.goto(`/buyer?key=${key}`);
  await buyer.getByRole('button', { name: 'Use a throwaway test key' }).click();
  await expect(buyer.getByText('25.00 USDC')).toBeVisible();
  await buyer
    .getByRole('article')
    .filter({ has: buyer.locator(`a[href$="${key}"]`) })
    .getByRole('button', { name: 'Pay the owner' })
    .click();
  await expect(buyer.getByText(/^Paid .* USDC to the owner/)).toBeVisible();

  await note.getByRole('button', { name: 'Redeem' }).click();
  // The note's row goes once every note is redeemed; the confirmation stays.
  await expect(notes.getByText(/^Redeemed\. [\d.,]+ USDC came to your account\./)).toBeVisible();
  await expect(notes.getByText(/^You hold no notes/)).toBeVisible({ timeout: 1_000 });
});

test('an open financier desk asks the public server for little', async ({ page, request }) => {
  const { rpc_url } = await (await request.get('/api/config')).json();
  let asked = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().startsWith(rpc_url)) asked++;
  });
  await page.goto('/factor');
  await page.getByRole('button', { name: 'Use a throwaway test key' }).click();
  await expect(page.getByText('25.00 USDC')).toBeVisible();
  await expect(page.locator('section[aria-labelledby=notes]').getByText(/^You hold no notes/)).toBeVisible();
  await page.waitForTimeout(5_000);
  // Two refreshes of every list on the page.
  asked = 0;
  await page.waitForTimeout(31_000);
  expect(asked).toBeLessThan(12);
});
