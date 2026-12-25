import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { testKey } from './devices';

// Runs where the register takes proofs, which is version 3 and later. The first proof downloads the public setup file.
test('a seller hides the buyer, and one link shows a financier who it is', async ({ page, browser }) => {
  test.setTimeout(300_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/hide');
  const start = page.getByRole('button', { name: 'Get an invoice' });
  const closed = page.getByText('The register on this network does not take proofs yet');
  await expect(start.and(page.locator(':enabled')).or(closed)).toBeVisible();
  test.skip(await closed.isVisible(), 'This register does not take proofs yet.');
  await page.goto('/seller');
  await testKey(page);
  await page.getByRole('button', { name: 'Make a test invoice' }).click();
  await expect(page.getByText('TEST key, not a government')).toBeVisible();
  await page.getByRole('checkbox', { name: /Hide my buyer/ }).check();
  await expect(page.getByText('stays in this browser')).toHaveCount(2);
  const buyer = (
    await page
      .locator('dl > div', { has: page.getByText('Buyer', { exact: true }) })
      .locator('dd')
      .innerText()
  ).split(' ')[0]!;
  expect(buyer).toMatch(/^00[A-Z0-9]{13}$/);

  // Nothing that leaves the page from here on names the buyer, in plain text or inside a transaction.
  const leaked: string[] = [];
  page.on('request', (r) => {
    const body = r.postData() ?? '';
    const packed = [...body.matchAll(/[A-Za-z0-9+/]{40,}={0,2}/g)].map(([b]) =>
      Buffer.from(b, 'base64').toString('latin1'),
    );
    if ([r.url(), body, ...packed].some((text) => text.includes(buyer))) leaked.push(r.url());
  });
  await page.getByRole('button', { name: 'Register invoice' }).click();
  await expect(page.getByText('Registered. The invoice is in your list below')).toBeVisible({ timeout: 180_000 });
  expect(leaked).toEqual([]);

  const line = page.getByRole('article').first();
  await expect(line.getByText('Buyer not named')).toBeVisible();
  const link = (await line.getByRole('link', { name: 'Open it' }).getAttribute('href'))!;
  const financier = await (await browser.newContext()).newPage();
  await financier.goto(link);
  const panel = financier.locator('section[aria-labelledby=hidden-buyer]');
  await expect(
    panel.getByText(`The buyer is ${buyer}. The tax number and the secret match this record.`),
  ).toBeInViewport();
  const { violations } = await new AxeBuilder({ page: financier })
    .include('section[aria-labelledby=hidden-buyer]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await panel.getByLabel('Buyer’s tax number').fill('00AAAAA0000A1Z5');
  await panel.getByRole('button', { name: 'Compare' }).click();
  await expect(panel.getByRole('alert')).toHaveText('This is not the buyer on this record, or the secret is wrong.');
  expect(problems).toEqual([]);
});
