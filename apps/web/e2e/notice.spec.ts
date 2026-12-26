import { expect, test } from '@playwright/test';
import { parseIndiaQr } from '@pledge/sdk';
import { readBarcodes } from 'zxing-wasm/reader';

test('the holder of an invoice prints a letter that the buyer can check', async ({ page, request, baseURL }) => {
  const { showcase } = await (await request.get('/api/config')).json();
  const { key } = showcase.taken as { key: string };
  await page.goto(`/notice?key=${key}`);
  const letter = page.getByRole('article', { name: 'Notice of assignment' });
  await expect(letter).toContainText('TEST, no money is owed');
  await expect(letter).toContainText('names the account that holds this invoice');
  const { record } = await (await request.get(`/api/records/${key}`)).json();
  await expect(letter).toContainText(record.owner);

  await page.getByLabel('The seller’s name').fill('Asha Weaving Works');
  await page.getByLabel('Invoice number').fill('AW/2026/0417');
  await expect(letter).toContainText('Asha Weaving Works has sold us this invoice.');
  await expect(letter).toContainText('AW/2026/0417');

  // On paper only the letter is left, and its code opens the page for paying this invoice.
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('banner')).toBeHidden();
  await expect(page.getByLabel('Invoice number')).toBeHidden();
  const code = page.getByAltText('QR code that opens the page for paying this invoice');
  await expect(code).toBeVisible();
  const [read] = await readBarcodes(await code.screenshot({ scale: 'device' }));
  expect(read?.text).toBe(`${new URL(baseURL!).origin}/buyer?key=${key}`);
});

test('a holder who is paid by bank gives the buyer its bank details, and they stay in the browser', async ({
  page,
  request,
}) => {
  const { showcase } = await (await request.get('/api/config')).json();
  const { key, document } = showcase.taken as { key: string; document: string };
  const invoice = parseIndiaQr(document);
  // The register keeps what was paid outside it apart.
  await page.route(`**/api/records/${key}`, async (r) => {
    const body = await (await r.fetch()).json();
    await r.fulfill({ json: { ...body, record: { ...body.record, external: 1 } } });
  });
  const sent: string[] = [];
  page.on('request', (r) => sent.push(r.url() + (r.postData() ?? '')));
  await page.goto(`/notice?key=${key}`);
  const letter = page.getByRole('article', { name: 'Notice of assignment' });
  await expect(page.getByRole('radio', { name: 'By bank, in INR' })).toBeChecked();
  await expect(letter).toContainText('Please pay it to our account below, and not to the seller.');
  await expect(letter).not.toContainText('Still to pay');
  await page.getByLabel('Your bank details').fill('Rohini Finance\nAccount 0012 3456');
  await expect(letter).toContainText(
    `Please pay ${(Number(invoice.face) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })} INR by bank to:`,
  );
  await expect(letter).toContainText('Account 0012 3456');
  await expect(letter).toContainText('Bank details in a letter can be forged.');

  await page.getByLabel('IRN, from the invoice').fill('ab'.repeat(32));
  await expect(page.getByText('The record was not made from this number')).toBeVisible();
  await expect(letter).not.toContainText('ab'.repeat(32));
  await page.getByLabel('IRN, from the invoice').fill(invoice.irn);
  await expect(page.getByText('This is the number that the record was made from.')).toBeVisible();
  await expect(letter).toContainText(invoice.irn);

  await page.getByRole('radio', { name: 'Through the register, in test USDC' }).check();
  await expect(letter).toContainText('at the MOCK rate of the day we bought it');
  await expect(letter).not.toContainText('Account 0012 3456');
  expect(sent.filter((s) => s.includes('Rohini') || s.includes('0012') || s.includes(invoice.irn))).toEqual([]);
});

test('a buyer who scans the letter sees the invoice before anything is asked of them', async ({ page, request }) => {
  const { showcase } = await (await request.get('/api/config')).json();
  const { key } = showcase.taken as { key: string };
  let external = 0;
  await page.route(`**/api/records/${key}`, async (r) => {
    const body = await (await r.fetch()).json();
    await r.fulfill({ json: { ...body, record: { ...body.record, external } } });
  });
  await page.goto(`/buyer?key=${key}`);
  const asked = page.locator('section[aria-labelledby=asked]');
  await expect(asked.getByRole('article')).toContainText('INR');
  await expect(asked).toContainText('Held by');
  await expect(asked).toContainText('Compare the holder with the one in your letter.');
  expect((await asked.boundingBox())!.y).toBeLessThan(
    (await page.getByRole('heading', { name: 'Open a test account' }).boundingBox())!.y,
  );
  external = 1;
  await page.reload();
  await expect(asked).toContainText('call the seller on a number you already have before you pay');
  await expect(asked.getByRole('article')).toContainText('which the register did not see paid');
  await page.goto(`/buyer?key=${'0'.repeat(64)}`);
  await expect(page.getByRole('main').getByText('This invoice is not in the register.')).toBeVisible();
});

test('a letter is printed only if it is still true', async ({ page, request }) => {
  const { showcase, rpc_url } = await (await request.get('/api/config')).json();
  const { key } = showcase.taken as { key: string };
  await page.addInitScript(() => {
    window.print = () => document.documentElement.classList.add('printed');
  });
  let nothing = '';
  let now: 'learn' | 'ask' | 'gone' = 'learn';
  await page.route(
    (url) => url.href.startsWith(rpc_url),
    async (r) => {
      if (now === 'gone') {
        const { id } = r.request().postDataJSON() as { id: number };
        return r.fulfill({
          headers: { 'access-control-allow-origin': '*' },
          json: { ...(JSON.parse(nothing) as object), id },
        });
      }
      const answer = await r.fetch();
      if (now === 'learn') nothing = await answer.text();
      return r.fulfill({ response: answer });
    },
  );
  // What the contract says of an invoice it does not have.
  await page.goto(`/notice?key=${'0'.repeat(64)}`);
  await expect(page.getByText('This invoice is not in the register.')).toBeVisible();
  now = 'ask';
  await page.goto(`/notice?key=${key}`);
  const print = page.getByRole('button', { name: 'Print it or save it as a PDF' });
  await print.click();
  await expect(page.locator('html.printed')).toHaveCount(1);
  await page.evaluate(() => document.documentElement.classList.remove('printed'));
  now = 'gone';
  await print.click();
  await expect(page.getByText('This invoice is not in the register.')).toBeVisible();
  await expect(page.locator('html.printed')).toHaveCount(0);
});

test('no letter for an invoice that nobody holds', async ({ page }) => {
  await page.goto('/notice');
  await expect(page.getByText('Open this page from an invoice you hold')).toBeVisible();
  await page.goto(`/notice?key=${'0'.repeat(64)}`);
  await expect(page.getByText('This invoice is not in the register.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Notice of assignment' })).toBeHidden();
});
