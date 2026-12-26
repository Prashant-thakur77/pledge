import AxeBuilder from '@axe-core/playwright';
import { type Page, expect, test } from '@playwright/test';

/** Collects everything that leaves the page and holds `secret`, in plain text or inside a transaction. */
function watch(page: Page, secret: string): string[] {
  const leaked: string[] = [];
  page.on('request', (r) => {
    const body = r.postData() ?? '';
    const packed = [...body.matchAll(/[A-Za-z0-9+/]{40,}={0,2}/g)].map(([b]) =>
      Buffer.from(b, 'base64').toString('latin1'),
    );
    if ([r.url(), body, ...packed].some((text) => text.includes(secret))) leaked.push(new URL(r.url()).pathname);
  });
  return leaked;
}

test('a page that is open while the register gets its next version opens by itself', async ({ page }) => {
  // The page asks for the version by simulating a call. Nobody answers at first, then the old code does, then the new one.
  const answers = [undefined, 'AAAAAwAAAAI=', 'AAAAAwAAAAM='];
  let asked = 0;
  await page.route(/stellar\.org/, async (r) => {
    const body = r.request().postDataJSON() as { method?: string; params?: { transaction?: string } } | null;
    const call = Buffer.from(body?.params?.transaction ?? '', 'base64').toString('latin1');
    if (body?.method !== 'simulateTransaction' || !call.includes('version')) return r.continue();
    const version = answers[Math.min(asked++, answers.length - 1)];
    if (!version) return r.abort();
    const answer = await r.fetch();
    const said = await answer.json();
    said.result.results[0].xdr = version;
    await r.fulfill({ response: answer, json: said });
  });
  await page.goto('/hide');
  const start = page.getByRole('button', { name: 'Get an invoice' });
  await expect(page.getByRole('button', { name: 'Opens with version 3' })).toBeDisabled({ timeout: 20_000 });
  await expect(start).toBeEnabled({ timeout: 45_000 });
  await expect(page.getByText('does not take proofs yet')).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

// Runs in full where the register takes proofs, which is version 3 and later. The first proof downloads the public setup file.
test('a visitor hides the customer, looks for it on the ledger, and cannot register the invoice again', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/hide');
  const start = page.getByRole('button', { name: 'Get an invoice' });
  const closed = page.getByText('The register on this network does not take proofs yet');
  await expect(start.and(page.locator(':enabled')).or(closed)).toBeVisible();
  if (await closed.isVisible()) {
    await expect(page.getByRole('button', { name: 'Opens with version 3' })).toBeDisabled();
    test.skip(true, 'This register does not take proofs yet.');
  }
  await start.click();
  const slip = page.locator('aside[aria-labelledby=paper]');
  const prove = page.getByRole('button', { name: 'Prove it and register the proof' });
  await expect(prove).toBeEnabled({ timeout: 60_000 });
  const customer = await slip.locator('dl').first().locator('dd').first().innerText();
  expect(customer).toMatch(/^00[A-Z0-9]{13}$/);

  const leaked = watch(page, customer);
  await prove.click();
  await expect(page.getByText(/^The proof took \d+\.\d seconds on this computer/)).toBeVisible({ timeout: 180_000 });
  await expect(slip.getByText('Not shown')).toHaveCount(3);

  await page.getByRole('button', { name: 'Read the transaction and search it' }).click();
  await expect(page.getByText('No customer in it')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Not in it', { exact: true })).toHaveCount(6);
  await expect(page.getByText('In it', { exact: true })).toHaveCount(4);
  const search = page.getByLabel('Search it for anything else');
  await search.fill(customer);
  await expect(page.getByText(`${customer} is not in it.`)).toBeVisible();
  await search.fill('TEST-PLEDGE-1');
  await expect(page.getByText('TEST-PLEDGE-1 is in it.')).toBeVisible();
  // The amount is there as the page writes it too, and the key as whoever knows it would paste it.
  await search.fill(
    await page
      .locator('li', { hasText: /^The amount/ })
      .locator('.mono')
      .innerText(),
  );
  await expect(page.getByText(/ INR is in it\.$/)).toBeVisible();
  expect(leaked).toEqual([]);

  await page.getByRole('button', { name: 'Register the same invoice with its QR code' }).click();
  await expect(page.getByText('This invoice is already in the register.')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'One record, and no customer list' })).toBeVisible();
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  expect(problems).toEqual([]);

  // The link shows the customer to whoever is given it.
  const link = (await page.getByRole('link', { name: 'Open it' }).getAttribute('href'))!;
  await page.goto(link);
  await expect(
    page.getByText(`The buyer is ${customer}. The tax number and the secret match this record.`),
  ).toBeVisible();
});
