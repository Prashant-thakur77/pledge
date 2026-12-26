import { expect, test } from '@playwright/test';
import { addPasskeyDevice, testKey } from './devices';

test('a passkey made at one desk opens at another, and stays open there', async ({ page }) => {
  await addPasskeyDevice(page);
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
  // It is cleared from an answer of the service: on a page, another desk could still be writing.
  await page.goto('/api/config');
  await page.evaluate(() => localStorage.clear());
  await page.goto('/factor');
  await page.getByRole('button', { name: 'I already have a passkey here' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'This browser does not know the account of that passkey. Create a new one, or use a test key.',
  );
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
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'You closed the wallet or said no. Nothing was sent.',
  );
});

test('an unknown balance is not zero, and is asked for again', async ({ page }) => {
  await page.route('**/api/demo/fund', (r) =>
    r.fulfill({ status: 429, json: { success: false, error: 'The demo treasury is empty for today.' } }),
  );
  let dead = true;
  await page.route(
    (url) => url.origin !== new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin,
    (r) => {
      const sent = JSON.parse(r.request().postData() ?? '{}') as { params?: { transaction?: string } };
      const asksForBalance = Buffer.from(sent.params?.transaction ?? '', 'base64').includes('balance');
      return dead && asksForBalance ? r.abort() : r.continue();
    },
  );
  await page.goto('/factor');
  await testKey(page);
  await expect(page.getByText('Balance', { exact: true }).locator('..')).toContainText('… USDC');
  await expect(page.getByRole('heading', { name: 'On offer' })).toBeVisible();
  await expect(page.getByText(/You have (no|0)/)).toHaveCount(0);
  dead = false;
  await expect(page.getByText('Balance', { exact: true }).locator('..')).toContainText('0.00 USDC', {
    timeout: 20_000,
  });
});

test('an account that had its test money is not offered it again', async ({ page }) => {
  let answer = () => {};
  const silent = new Promise<void>((done) => {
    answer = done;
  });
  await page.route('**/api/demo/fund', async (r) => {
    await silent;
    await r.fulfill({
      status: 429,
      json: { success: false, error: 'Each account gets test money once. Use another account to go on.' },
    });
  });
  await page.goto('/buyer');
  await testKey(page);
  const again = page.getByRole('button', { name: /test USDC/ });
  await expect(again).toBeVisible();
  answer();
  await expect(page.getByText('Each account gets test money once. Use another account to go on.')).toBeVisible();
  await expect(again).toHaveCount(0);
  // The browser keeps the only copy of this key, so the page asks first.
  page.once('dialog', (d) => d.dismiss());
  await page.getByRole('button', { name: 'Use another account' }).click();
  await expect(page.getByText('Test key in this browser')).toBeVisible();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Use another account' }).click();
  await expect(page.getByText('Each account gets test money once.')).toHaveCount(0);
});

test('test money that came without an answer is seen all the same', async ({ page }) => {
  await page.route('**/api/demo/fund', async (r) => {
    expect((await r.fetch()).ok()).toBe(true);
    await page.waitForTimeout(8_000);
    await r.fulfill({ status: 429, json: { success: false, error: 'The demo treasury is empty for today.' } });
  });
  await page.goto('/buyer');
  await testKey(page);
  await expect(page.getByText('The demo treasury is empty for today.')).toBeVisible();
  await expect(page.getByText('25.00 USDC')).toBeVisible();
});

test('an offer that ends while the page is open says so, and has nothing left to press', async ({ page, request }) => {
  const { key } = await (await request.post('/api/demo/offer', { data: {} })).json();
  await page.clock.install();
  await page.goto('/factor');
  await testKey(page);
  const line = page
    .getByRole('region', { name: 'On offer' })
    .getByRole('article')
    .filter({ has: page.locator(`a[href$="${key}"]`) });
  await expect(line.getByRole('button', { name: 'Take it and pay' })).toBeVisible();
  // The demo seller's offers stand for a month.
  await page.clock.setSystemTime(Date.now() + 40 * 86_400_000);
  await expect(line).toContainText('The time for this offer is over.', { timeout: 30_000 });
  await expect(line.getByRole('button', { name: 'Take it and pay' })).toHaveCount(0);
});

test('a withdrawal says what is wrong with an amount, survives a reload, and can be begun again', async ({ page }) => {
  // The anchor is played here: 30 USDC were typed into its form, and the account has none.
  const asked: string[] = [];
  let state: object = { id: '7', status: 'pending_user_transfer_start', amount_in: '30' };
  await page.route('https://testanchor.stellar.org/**', (r) => {
    asked.push(r.request().url());
    return r.fulfill({ json: { transaction: state } });
  });
  await page.route('**/api/demo/fund', (r) =>
    r.fulfill({ status: 429, json: { success: false, error: 'The demo treasury is empty for today.' } }),
  );
  await page.goto('/withdraw');
  const account = await testKey(page);
  const sum = page.getByLabel('Amount in USDC');
  await sum.fill('2.555');
  await expect(
    page.getByText('Write an amount above zero like this: 2.50. At most two digits after the point.'),
  ).toBeVisible();
  await sum.fill('2,5');
  await expect(page.getByText('Write an amount above zero')).toHaveCount(0);

  await page.evaluate(
    ([account]) =>
      localStorage.setItem(
        'pledge.withdrawal',
        JSON.stringify({ account, at: Date.now(), token: 't', id: '7', url: 'about:blank', amount: '2.50' }),
      ),
    [account],
  );
  await page.reload();
  await expect(
    page.getByText('The anchor is waiting for 30 USDC. You have 0.00, so start again with a smaller amount.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send 30 USDC' })).toBeDisabled();
  state = { id: '7', status: 'incomplete' };
  await expect(page.getByRole('link', { name: 'Open the anchor’s form' })).toBeVisible();
  await page.getByRole('button', { name: 'Start again' }).click();
  await expect(page.getByRole('button', { name: 'Sign in and continue' })).toBeVisible();
  expect(asked.every((url) => url.includes('/sep24/transaction?id=7'))).toBe(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign in and continue' })).toBeVisible();
});

test('an offer stays in its place while it is asked for and while its refusal is read, though the list has dropped it', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  const { rpc_url } = await (await request.get('/api/config')).json();
  const { key } = await (await request.post('/api/demo/offer', { data: {} })).json();
  const offers = /\/api\/records\?offered=1/;
  let hidden = false;
  await page.route(offers, async (r) => {
    const answer = await r.fetch();
    const { records } = await answer.json();
    await r.fulfill({
      response: answer,
      json: { records: hidden ? records.filter((x: { key: string }) => x.key !== key) : records },
    });
  });
  let open = () => {};
  let gate: Promise<void> | undefined;
  await page.route(
    (url) => url.href.startsWith(rpc_url),
    async (r) => {
      await gate;
      await r.continue();
    },
  );

  await page.goto('/factor');
  await testKey(page);
  const list = page.getByRole('region', { name: 'On offer' });
  const line = list.getByRole('article').filter({ has: page.locator(`a[href$="${key}"]`) });
  await expect(line.getByLabel('Advance in USDC')).not.toHaveValue('');
  const place = await list
    .getByRole('article')
    .evaluateAll((all, k) => all.findIndex((a) => a.querySelector(`a[href$="${k}"]`)), key);
  gate = new Promise((done) => {
    open = done;
  });
  hidden = true;
  await line.getByRole('button', { name: 'Try twice the amount' }).click();
  for (let i = 0; i < 2; i++) await page.waitForResponse(offers);
  await expect(line.getByRole('button', { name: 'Asking the contract…' })).toBeVisible();
  await expect(list.getByRole('article').nth(place).locator(`a[href$="${key}"]`)).toBeVisible();
  open();
  await expect(line.getByRole('alert')).toHaveText(/^Refused\. .*larger than the invoice itself/);

  // Somebody else takes it, and the list never named it again in between. The line says so, and offers nothing more to press.
  const other = await (await browser.newContext({ baseURL })).newPage();
  await other.goto(`/factor?key=${key}`);
  await testKey(other);
  await expect(other.getByText('25.00 USDC')).toBeVisible();
  await other
    .getByRole('article')
    .filter({ has: other.locator(`a[href$="${key}"]`) })
    .getByRole('button', { name: 'Take it and pay' })
    .click();
  await expect(other.getByText(/^Yours\. .* USDC went to the seller/)).toBeVisible();
  await other.context().close();
  await expect(line.getByText('Another financier holds this invoice now.')).toBeVisible();
  await expect(line.getByText('Financed', { exact: true })).toBeVisible();
  await expect(line.getByRole('alert')).toBeVisible();
  await expect(line.getByRole('button')).toHaveCount(0);
});
