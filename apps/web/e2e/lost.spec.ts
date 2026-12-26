// A phone changes from Wi-Fi to mobile just as an answer comes back. The call went through, and the page does not know it.
// Whoever presses the button again must get on, and must not be told that something is wrong.
import { type Page, expect, test } from '@playwright/test';

/** Lets the next call of `fn` through to the ledger and drops the answer. */
async function loseAnswer(page: Page, fn: string) {
  let lost = false;
  await page.route('**/api/relay', async (r) => {
    const func = Buffer.from(r.request().postDataJSON().func, 'base64').toString('latin1');
    if (lost || !func.includes(fn)) return r.continue();
    lost = true;
    expect(await (await r.fetch()).json()).toMatchObject({ success: true });
    await r.abort();
  });
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** Presses, sees that no answer came, and presses again. */
async function pressTwice(page: Page, name: string, fn: string) {
  await expect(button(page, name)).toBeEnabled({ timeout: 60_000 });
  await loseAnswer(page, fn);
  await button(page, name).click();
  await expect(page.getByRole('alert').filter({ hasText: 'No answer came back' })).toContainText(
    'You can press the button again, or start again from step 1.',
    { timeout: 180_000 },
  );
  await page.unroute('**/api/relay');
  await button(page, name).click();
}

test('the trial goes on after a lost answer at the sale and at the payment', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/try');
  await button(page, 'Make and register an invoice').click();
  await pressTwice(page, 'Finance it as Financier A', 'pledge');
  await expect(page.getByText(/USDC went to the seller, and the record now names Financier A/)).toBeVisible({
    timeout: 60_000,
  });
  await button(page, 'Finance it again as Financier B').click();
  await expect(page.getByText(/It failed on the ledger/)).toBeVisible({ timeout: 60_000 });
  await pressTwice(page, 'Pay it as the buyer', 'pay');
  await expect(page.getByRole('heading', { name: 'That was the whole register' })).toBeVisible({ timeout: 60_000 });
  // The transactions whose answers were lost are there too.
  await expect(page.getByText(/^5 transactions and one refusal in/)).toBeVisible();

  // The record opens beside the finished run, which would be gone otherwise.
  const [record] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('link', { name: 'See its record' }).click(),
  ]);
  await expect(record).toHaveURL(/\/explorer\?key=[0-9a-f]{64}$/);
  await expect(page.getByRole('heading', { name: 'That was the whole register' })).toBeVisible();
});

test('two lending apps: a lost answer at a sale to each kind, and at the payment', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/twice');
  await button(page, 'Get an invoice').click();
  await pressTwice(page, 'Sell it to App A', 'sell');
  await expect(page.getByRole('group', { name: 'App A, without the register' }).getByText('Paid you')).toBeVisible({
    timeout: 60_000,
  });
  await button(page, 'Sell it to App B too').click();
  await expect(page.getByText(/^You were paid twice/)).toBeVisible({ timeout: 60_000 });
  await pressTwice(page, 'Sell it to App A', 'sell');
  await expect(page.getByRole('group', { name: 'App A, with the register' }).getByText('Paid you')).toBeVisible({
    timeout: 60_000,
  });
  await button(page, 'Sell it to App B too').click();
  await expect(page.getByText('You were paid once.')).toBeVisible({ timeout: 60_000 });
  await pressTwice(page, 'Pay it as the buyer', 'pay');
  await expect(page.getByText('The rest, to you')).toBeVisible({ timeout: 60_000 });
});

test('a hidden customer can still be shown when the answer to the proof was lost', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('/hide');
  const start = button(page, 'Get an invoice');
  const closed = page.getByText('The register on this network does not take proofs yet');
  await expect(start.and(page.locator(':enabled')).or(closed)).toBeVisible();
  test.skip(await closed.isVisible(), 'This register does not take proofs yet.');
  await start.click();
  await pressTwice(page, 'Prove it and register the proof', 'register');
  await expect(page.getByText(/^The proof took \d+\.\d seconds on this computer/)).toBeVisible({ timeout: 180_000 });
  await button(page, 'Read the transaction and search it').click();
  await expect(page.getByText('No customer in it')).toBeVisible({ timeout: 60_000 });
  await button(page, 'Register the same invoice with its QR code').click();
  // The secret behind the proof on the ledger is the one that this browser kept.
  const link = page.getByRole('link', { name: 'Open it' });
  await expect(link).toBeVisible({ timeout: 60_000 });
  await page.goto((await link.getAttribute('href'))!);
  await expect(page.getByText('The tax number and the secret match this record.')).toBeVisible({ timeout: 60_000 });
});

test('a visitor can leave a step that fails, and lands on the first one', async ({ page }) => {
  await page.goto('/try');
  await page.route('**/api/demo/invoice', (r) =>
    r.fulfill({ status: 500, json: { error: 'The service did not make an invoice.' } }),
  );
  await button(page, 'Make and register an invoice').click();
  await button(page, 'start again from step 1').click();
  await expect(page.getByText('The service did not make an invoice.')).toHaveCount(0);
  await expect(button(page, 'Make and register an invoice')).toBeFocused();
  await expect(button(page, 'Make and register an invoice')).toBeInViewport();
});

test('the desks: a lost answer at a purchase and at a part payment, which must not be paid twice', async ({ page }) => {
  test.setTimeout(300_000);
  const account = () => button(page, 'Use a throwaway test key').click();
  await page.goto('/seller');
  await account();
  await button(page, 'Make a test invoice').click();
  await button(page, 'Register invoice').click();
  const line = page.getByRole('article').first();
  await button(page, 'Offer it').click();
  await expect(line.getByText('On offer to every financier.')).toBeVisible();
  const next = await line.getByRole('link', { name: 'Next: finance it as a financier' }).getAttribute('href');

  await page.goto(next!);
  await account();
  await expect(page.getByText('25.00 USDC')).toBeVisible();
  const offer = page.getByRole('article').filter({ has: page.locator(`a[href$="${next!.split('=')[1]}"]`) });
  await expect(offer.getByLabel('Advance in USDC')).not.toHaveValue('');
  await loseAnswer(page, 'pledge');
  await offer.getByRole('button', { name: 'Take it and pay' }).click();
  await expect(offer.getByRole('alert')).toContainText('No answer came back', { timeout: 180_000 });
  await page.unroute('**/api/relay');
  await offer.getByRole('button', { name: 'Take it and pay' }).click();
  await expect(page.getByText(/^Yours\. .* USDC went to the seller/)).toBeVisible();

  await page.goto(next!.replace('factor', 'buyer'));
  await account();
  await expect(page.getByText('25.00 USDC')).toBeVisible();
  const debt = page.getByRole('article').filter({ has: page.locator(`a[href$="${next!.split('=')[1]}"]`) });
  await debt.getByLabel('Payment in USDC').fill('1');
  await loseAnswer(page, 'pay');
  await debt.getByRole('button', { name: 'Pay the owner' }).click();
  await expect(debt.getByRole('alert')).toContainText('No answer came back', { timeout: 180_000 });
  await page.unroute('**/api/relay');
  await debt.getByRole('button', { name: 'Pay the owner' }).click();
  await expect(page.getByText(/^Your last payment had gone through: 1\.00 USDC/)).toBeVisible();

  // This time the phone is offline before the payment leaves. The second press is the one that pays, and it pays once.
  await page.goto('/buyer');
  const rest = debt.getByLabel('Payment in USDC');
  await expect(rest).not.toHaveValue('');
  const before = Number(await rest.inputValue());
  await rest.fill('2');
  await page.route('**/api/relay', (r) => r.abort());
  await debt.getByRole('button', { name: 'Pay the owner' }).click();
  await expect(debt.getByRole('alert')).toContainText('No answer came back');
  await page.unroute('**/api/relay');
  await debt.getByRole('button', { name: 'Pay the owner' }).click();
  await expect(page.getByText('Paid 2.00 USDC to the owner of the invoice.')).toBeVisible();
  await expect(rest).toHaveValue((before - 2).toFixed(7));

  // The rest closes the invoice, so the list drops it. The line stays until its payer knows, also long after the payment before.
  await page.waitForTimeout(8_000);
  await loseAnswer(page, 'pay');
  await debt.getByRole('button', { name: 'Pay the owner' }).click();
  await expect(debt.getByRole('alert')).toContainText('No answer came back', { timeout: 180_000 });
  await page.unroute('**/api/relay');
  await expect(debt.getByText('Paid', { exact: true })).toBeVisible();
  await debt.getByRole('button', { name: 'Pay the owner' }).click();
  await expect(page.getByText(/^Your last payment had gone through: .* USDC/)).toBeVisible();
  await expect(debt).toHaveCount(0);
});
