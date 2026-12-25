import { type BrowserContext, type Page, expect, test } from '@playwright/test';

/** Gives the browser a passkey device that approves everything. */
async function addPasskeyDevice(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

/** Fails the test if a page logs an error, or brings a whole ledger to learn its number. */
function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('request', (r) => {
    if (r.postData()?.includes('getLatestLedger')) problems.push('asked for everything in the latest ledger');
  });
  return problems;
}

test.describe.serial('one invoice', () => {
  let context: BrowserContext;
  let page: Page;
  let problems: string[];
  let key = '';

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext();
    page = await context.newPage();
    problems = watch(page);
    await addPasskeyDevice(page);
  });
  test.afterAll(() => context.close());

  test('a seller opens a passkey account, registers and offers an invoice', async () => {
    await page.goto('/seller');
    await page.getByRole('button', { name: 'Create a passkey account' }).click();
    await expect(page.getByText('Passkey account', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Make a test invoice' }).click();
    await expect(page.getByText('TEST key, not a government')).toBeVisible();
    await expect(page.getByText('L3 TEST signature')).toBeVisible();
    await page.getByRole('button', { name: 'Register invoice' }).click();
    await expect(page.getByText('Registered. The invoice is in your list below')).toBeVisible();
    const line = page.getByRole('article').first();
    await expect(line.getByText('Free', { exact: true })).toBeVisible();
    key = new URL((await line.getByRole('link').getAttribute('href'))!, 'http://x').searchParams.get('key')!;
    await line.getByRole('button', { name: 'Offer it', exact: true }).click();
    await expect(line.getByText('On offer to every financier.')).toBeVisible();
    // A zero from the index once showed up as text here.
    await expect(line).not.toContainText('00Worth');
    await expect(line.getByRole('link', { name: 'Next: finance it as a financier' })).toHaveAttribute(
      'href',
      `/factor?key=${key}`,
    );
  });

  test('the desk goes on after a step: a second invoice, and away by the menu', async () => {
    await page.getByRole('button', { name: 'Make a test invoice' }).click();
    await page.getByRole('button', { name: 'Register invoice' }).click();
    await expect(page.getByRole('article')).toHaveCount(2);
    await expect(page.getByText('Registered. The invoice is in your list below')).toBeVisible();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'How it works' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /life of one record/i })).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('a financier cannot inflate it, then takes it', async () => {
    await page.goto(`/factor?key=${key}`);
    await page.getByRole('button', { name: 'Create a passkey account' }).click();
    // The test money comes without asking.
    await expect(page.getByText('25.00 USDC')).toBeVisible();
    const line = page.getByRole('article').filter({ has: page.locator(`a[href$="${key}"]`) });
    const amount = await line.getByLabel('Advance in USDC').inputValue();
    await line.getByRole('button', { name: 'Try twice the amount' }).click();
    await expect(line.getByRole('alert')).toHaveText(/larger than the invoice itself|above the share/);
    await expect(line.getByLabel('Advance in USDC')).toHaveValue(amount);
    await line.getByRole('button', { name: 'Take it and pay' }).click();
    await expect(page.getByText(/^Yours\. .* USDC went to the seller/)).toBeInViewport();
    await page.getByRole('button', { name: 'Try to finance it again' }).click();
    await expect(page.getByText('Refused. Another financier already owns this invoice.')).toBeVisible();
    await expect(line.getByText('Financed', { exact: true })).toBeVisible();
  });

  test('a second financier is refused', async ({ browser }) => {
    const other = await browser.newContext();
    const rival = await other.newPage();
    await rival.goto('/factor');
    await rival.getByRole('button', { name: 'Use a throwaway test key' }).click();
    const line = rival.getByRole('article').filter({ has: rival.locator(`a[href$="${key}"]`) });
    await line.getByRole('button', { name: 'Finance it anyway' }).click();
    await expect(line.getByRole('alert')).toHaveText('Refused. Another financier already owns this invoice.');
    await other.close();
  });

  test('the buyer pays the owner, and the explorer shows it all', async () => {
    await page.goto(`/buyer?key=${key}`);
    await page.getByRole('button', { name: 'Use a throwaway test key' }).click();
    await expect(page.getByText('25.00 USDC')).toBeVisible();
    const line = page.getByRole('article').filter({ has: page.locator(`a[href$="${key}"]`) });
    await line.getByRole('button', { name: 'Pay the owner' }).click();
    await expect(page.getByText(/^Paid .* USDC to the owner/)).toBeInViewport();
    await expect(line).toHaveCount(0);

    await page.goto('/explorer');
    await page.getByLabel('Invoice', { exact: true }).fill(key);
    expect(problems).toEqual([]);
    await page.getByRole('button', { name: 'Look it up' }).click();
    // It could be an IRN, so the page sends only its hash until the visitor says that it is a key.
    // Nobody registered that hash. The service says so with a 404, and the browser logs it.
    const asKey = page.getByRole('button', { name: 'look it up as a key' });
    await expect(asKey).toBeVisible();
    expect(problems.splice(0)).toEqual([expect.stringContaining('404 (Not Found)')]);
    await asKey.click();
    await expect(page.getByRole('heading', { name: 'This invoice is closed' })).toBeVisible();
    await expect(page.getByText('Paid in full')).toBeVisible();
    await expect(page.getByText(/^The contract refused \d+ attempts? on this invoice/)).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('an invoice without proof is there when the seller hands it to the financier', async () => {
    await page.goto('/seller');
    await page.getByRole('tab', { name: /No proof/ }).click();
    await page.getByRole('button', { name: 'Make a test invoice' }).click();
    await page.getByRole('button', { name: 'Register invoice' }).click();
    await expect(page.getByText('Registered. The invoice is in your list below')).toBeVisible();
    const line = page.getByRole('article').first();
    await expect(line.getByText('L0', { exact: false }).first()).toBeVisible();
    await line.getByRole('button', { name: 'Offer it', exact: true }).click();
    await line.getByRole('link', { name: 'Next: finance it as a financier' }).click();
    // The list starts with government signatures only, but whoever was sent here for one invoice must see it.
    const named = new URL(page.url()).searchParams.get('key')!;
    await expect(
      page
        .getByRole('article')
        .filter({ has: page.locator(`a[href$="${named}"]`) })
        .getByRole('button', { name: 'Take it and pay' }),
    ).toBeVisible();
    await expect(page.getByLabel('Lowest level you accept')).toHaveValue('0');
    expect(problems).toEqual([]);
  });

  test('a buyer confirms a debt that a seller sent', async () => {
    await page.goto('/seller');
    await page.getByRole('tab', { name: /Ask the buyer/ }).click();
    await expect(page.getByText('Filled in with the buyer account')).toBeVisible();
    await page.getByLabel('Invoice number').fill('A-17');
    await page.getByLabel('Amount in USD').fill('12.50');
    await page.getByRole('button', { name: 'Send to the buyer' }).click();
    await expect(page.getByText('Sent. The buyer sees it')).toBeVisible();
    await page.goto('/buyer');
    await page.getByRole('button', { name: 'I owe this' }).click();
    await expect(page.getByText('Confirmed. The seller can now offer')).toBeVisible();
    await expect(page.getByRole('article').getByText('L1 Buyer confirmed').first()).toBeVisible();
    expect(problems).toEqual([]);
  });
});
