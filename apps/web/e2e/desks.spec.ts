import { type Page, expect, test } from '@playwright/test';

/** Opens a throwaway test key on the page, and gives back its address. */
async function testKey(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Use a throwaway test key' }).click();
  return (await page.getByText('Test key in this browser').locator('..').locator('.mono').getAttribute('title'))!;
}

test('a passkey made at one desk opens at another, and stays open there', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  const account = page.getByText('Passkey account', { exact: true }).locator('..').locator('.mono');
  await page.goto('/seller');
  await page.getByRole('button', { name: 'Create a passkey account' }).click();
  const made = await account.getAttribute('title');
  await page.goto('/buyer');
  await page.getByRole('button', { name: 'I already have a passkey here' }).click();
  await expect(account).toHaveAttribute('title', made!);
  await page.reload();
  await expect(account).toHaveAttribute('title', made!);
  // Without what the browser kept, nobody can tell whose passkey it is. The page says so in words.
  await page.evaluate(() => localStorage.clear());
  await page.goto('/factor');
  await page.getByRole('button', { name: 'I already have a passkey here' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('This browser does not know the account of that passkey. Create a new one, or use a test key.');
});

test('closing the wallet picker is not an error in code', async ({ page }) => {
  await page.goto('/factor');
  await page.getByRole('button', { name: 'Connect a Stellar wallet' }).click();
  const picker = page.locator('header').filter({ has: page.getByRole('heading', { name: 'Connect Wallet' }) });
  // It does not listen while it slides in.
  await expect(async () => {
    await picker.getByRole('button').last().click({ timeout: 5_000 });
    await expect(picker).toHaveCount(0, { timeout: 1_000 });
  }).toPass();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('You closed the wallet or said no. Nothing was sent.');
});

test('an account that had its test money is not offered it again, and an unknown balance is not zero', async ({ page }) => {
  let answer = () => {};
  const silent = new Promise<void>((done) => { answer = done; });
  await page.route('**/api/demo/fund', async (r) => {
    await silent;
    await r.fulfill({ status: 429, json: { success: false, error: 'Each account gets test money once. Use another account to go on.' } });
  });
  await page.goto('/buyer');
  await testKey(page);
  const again = page.getByRole('button', { name: /test USDC/ });
  await expect(again).toBeVisible();
  answer();
  await expect(page.getByText('Each account gets test money once. Use another account to go on.')).toBeVisible();
  await expect(again).toHaveCount(0);
  await page.getByRole('button', { name: 'Use another account' }).click();
  await expect(page.getByText('Each account gets test money once.')).toHaveCount(0);
});

test('a withdrawal says what is wrong with an amount, survives a reload, and can be begun again', async ({ page }) => {
  // The anchor is played here: 30 USDC were typed into its form, and the account has none.
  const asked: string[] = [];
  let state: object = { id: '7', status: 'pending_user_transfer_start', amount_in: '30' };
  await page.route('https://testanchor.stellar.org/**', (r) => { asked.push(r.request().url()); return r.fulfill({ json: { transaction: state } }); });
  await page.route('**/api/demo/fund', (r) => r.fulfill({ status: 429, json: { success: false, error: 'The demo treasury is empty for today.' } }));
  await page.goto('/withdraw');
  const account = await testKey(page);
  const sum = page.getByLabel('Amount in USDC');
  await sum.fill('2.555');
  await expect(page.getByText('Write an amount above zero like this: 2.50. At most two digits after the point.')).toBeVisible();
  await sum.fill('2,5');
  await expect(page.getByText('Write an amount above zero')).toHaveCount(0);

  await page.evaluate(([account]) => localStorage.setItem('pledge.withdrawal', JSON.stringify({ account, at: Date.now(), token: 't', id: '7', url: 'about:blank', amount: '2.50' })), [account]);
  await page.reload();
  await expect(page.getByText('The anchor is waiting for 30 USDC. You have 0.00, so start again with a smaller amount.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send 30 USDC' })).toBeDisabled();
  state = { id: '7', status: 'incomplete' };
  await expect(page.getByRole('link', { name: 'Open the anchor’s form' })).toBeVisible();
  await page.getByRole('button', { name: 'Start again' }).click();
  await expect(page.getByRole('button', { name: 'Sign in and continue' })).toBeVisible();
  expect(asked.every((url) => url.includes('/sep24/transaction?id=7'))).toBe(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign in and continue' })).toBeVisible();
});
