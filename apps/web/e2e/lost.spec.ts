// A phone changes from Wi-Fi to mobile just as an answer comes back. The call went through, and the page does not know it.
// Whoever presses the button again must get on, and must not be told that something is wrong.
import { type Locator, type Page, expect, test } from '@playwright/test';
import { loseAnswer, testKey } from './devices';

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
  const box = debt.getByLabel('Payment in USDC');
  await expect(box).not.toHaveValue('');
  const owed = Number(await box.inputValue());
  await box.fill('1');
  await loseAnswer(page, 'pay');
  await debt.getByRole('button', { name: 'Pay the owner' }).click();
  await expect(debt.getByRole('alert')).toContainText('No answer came back', { timeout: 180_000 });
  await page.unroute('**/api/relay');
  await expect(debt.getByText(/paid 1\.00/)).toBeVisible();
  await debt.getByRole('button', { name: 'Pay the owner' }).click();
  await expect(page.getByText(/^Your last payment had gone through: 1\.00 USDC/)).toBeVisible();
  await expect(box).toHaveValue((owed - 1).toFixed(7));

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

test('a customer confirms and disputes a debt, and both answers get lost', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('/buyer');
  const customer = await testKey(page);
  await page.goto('/seller');
  await testKey(page);
  await page.getByRole('tab', { name: 'Ask the buyer to confirm' }).click();
  await page.getByLabel('Buyer’s account').fill(customer);
  await page.getByLabel('Invoice number').fill('LOST/1');
  await page.getByLabel('Amount in USD').fill('12');
  await button(page, 'Send to the buyer').click();
  await expect(page.getByText('Sent. The buyer sees it on the')).toBeVisible();

  await page.goto('/buyer');
  page.on('dialog', (d) => d.accept());
  /** `known` waits until the list has heard of the step that got no answer. The button must still be there then. */
  const twice = async (name: string, fn: string, lines: Locator, known: () => Promise<unknown>, after: RegExp) => {
    await loseAnswer(page, fn);
    await lines.getByRole('button', { name }).click();
    await expect(lines.getByRole('alert')).toContainText('No answer came back', { timeout: 180_000 });
    await page.unroute('**/api/relay');
    await known();
    await lines.getByRole('button', { name }).click();
    await expect(page.getByText(after)).toBeVisible({ timeout: 60_000 });
  };
  const line = (part: string) => page.locator(`section[aria-labelledby=${part}]`).getByRole('article');
  const owed = line('owed');
  await twice(
    'I owe this',
    'ack',
    line('requests'),
    () => expect(owed).toHaveCount(1, { timeout: 90_000 }),
    /^Confirmed\. The seller can now offer this invoice/,
  );
  await twice(
    'Dispute',
    'dispute',
    owed,
    () => expect(owed.getByText('Disputed', { exact: true })).toBeVisible({ timeout: 90_000 }),
    /^Disputed\. Nobody can finance or collect this invoice/,
  );
  await expect(owed.getByRole('button')).toHaveCount(0);
});

test('an invoice that leaves its list: the page finds out by itself what became of the step', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('/buyer');
  const heir = await testKey(page);
  await page.goto('/factor');
  await testKey(page);
  await expect(page.getByText('25.00 USDC')).toBeVisible();
  page.on('dialog', (d) => d.accept());
  const queue = page.locator('section[aria-labelledby=queue]');
  const held = page.locator('section[aria-labelledby=held]').getByRole('article').first();
  const none = page.getByText('You hold no invoice at the moment.');
  /** Takes an invoice, does one step with it whose answer gets lost, and presses nothing after that. */
  const step = async (name: string, fn: string, after: RegExp, left: Locator) => {
    const take = queue.getByRole('button', { name: 'Take it and pay' }).first();
    const ask = queue.getByRole('button', { name: 'Ask the demo seller for one' });
    await expect(take.or(ask).first()).toBeVisible();
    if (await ask.isVisible()) await ask.click();
    // The invoices differ in size, and the account's 25 USDC would not always pay for three full advances.
    await queue.getByLabel('Advance in USDC').first().fill('1');
    await take.click();
    await expect(page.getByText(/^Yours\. 1(\.0+)? USDC went to the seller/)).toBeVisible();
    await held.getByText('Sell, split or close this position').click();
    if (fn === 'transfer_pledge') await held.getByLabel('New owner’s account').fill(heir);
    await loseAnswer(page, fn);
    await held.getByRole('button', { name }).click();
    await expect(page.getByText(after)).toBeVisible({ timeout: 90_000 });
    await expect(left).toBeVisible();
    await expect(held.getByText('Sell, split or close this position')).toHaveCount(0);
    await page.unroute('**/api/relay');
    await page.reload();
    await expect(left).toBeVisible();
  };
  await step('Transfer it', 'transfer_pledge', /^Handed over to /, none);
  await step('Split it into notes', 'issue', /^Split into notes, one for each USDC still owed\./, none);
  await step(
    'Close as settled elsewhere',
    'release',
    /^Closed\. Nobody can finance or pay this invoice/,
    held.getByText('Closed by financier'),
  );

  await page.goto('/seller');
  await testKey(page);
  await button(page, 'Make a test invoice').click();
  await button(page, 'Register invoice').click();
  const line = page.getByRole('article').first();
  await line.getByRole('button', { name: 'Offer it to the vault' }).click();
  await expect(line.getByText('On offer to the vault only.')).toBeVisible();
  await loseAnswer(page, 'finance');
  await line.getByRole('button', { name: 'Have the vault finance it' }).click();
  await expect(page.getByText(/^The vault paid you [\d.,]+ USDC for invoice/)).toBeVisible({ timeout: 90_000 });
});
