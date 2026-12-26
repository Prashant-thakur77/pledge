// A pile of e-invoices, checked in the browser: PDFs, photos and texts.
import { type Page, expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const file = (name: string, mimeType: string) => ({
  name,
  mimeType,
  buffer: readFileSync(new URL(name, import.meta.url)),
});
const sample = readFileSync(new URL('../../../fixtures/in/nic_published_sample.jwt', import.meta.url), 'utf8').trim();
const choose = (page: Page) => page.getByLabel('Choose invoices');
const pile = (page: Page) => page.locator('section[aria-label="Your invoices"]');
const lines = (page: Page) => pile(page).locator('ul.sheet > li');
const text = (name: string, body: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(body) });
const ready = async (page: Page) => {
  await page.goto('/check');
  await expect(choose(page)).toBeEnabled();
};

test('a sample pile gets seven different answers', async ({ page }) => {
  await ready(page);
  // Twice, as an impatient visitor would. The pile must not come twice.
  await page.getByRole('button', { name: 'Try a sample pile of seven' }).dblclick();
  await expect(page.getByRole('heading', { name: '7 invoices checked' })).toBeVisible();
  for (const [i, answer] of [
    'Looks like another',
    'Looks like another',
    'Signed',
    'More than once here',
    'Altered',
    'Already financed',
    'Twice in this pile',
  ].entries()) {
    await expect(lines(page).nth(i)).toContainText(answer);
  }
  await expect(lines(page).nth(6)).toContainText('monday-11.pdf');
  // Nobody who pays only what is marked as fine pays for a part of a problem.
  await expect(lines(page).nth(3)).toContainText(
    'an altered version of it is in monday-11-revised.pdf, and the same invoice is also in other-seller-19.pdf',
  );
  await expect(lines(page).nth(5).getByRole('link', { name: 'See its record' })).toHaveAttribute(
    'href',
    /explorer\?key=[0-9a-f]{64}/,
  );
  await page.getByRole('button', { name: '3 stop' }).click();
  await expect(lines(page)).toHaveCount(3);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download as a spreadsheet' }).click(),
  ]);
  const sheet = readFileSync((await download.path())!, 'utf8').split('\r\n');
  expect(sheet).toHaveLength(8);
  expect(sheet[5]).toContain('"Altered"');

  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(page.getByRole('button', { name: 'Try a sample pile of seven' })).toBeVisible();
});

test('reads a PDF with three copies of one invoice and a payment code, a photo, and a file it cannot use', async ({
  page,
}) => {
  await ready(page);
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET') sent.push(r.postData() ?? '');
  });
  await choose(page).setInputFiles([
    file('e-invoice.pdf', 'application/pdf'),
    file('e-invoice-photo.jpg', 'image/jpeg'),
    text('notes.txt', 'no code here'),
  ]);
  await expect(page.getByRole('heading', { name: '2 invoices checked, 1 not read' })).toBeVisible();
  await expect(lines(page).nth(0)).toContainText('e-invoice.pdf');
  await expect(lines(page).nth(0)).toContainText('This one is signed');
  await expect(lines(page).nth(1)).toContainText('It is the same invoice as in e-invoice.pdf.');
  await expect(lines(page).nth(2)).toContainText('No signed QR code was found in it.');
  // The page promises that the invoice stays in the browser.
  expect(sent.length).toBeGreaterThan(0);
  for (const body of sent) expect(body).not.toContain(sample.split('.')[1]!.slice(0, 40));

  await choose(page).setInputFiles({
    name: 'broken.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7 broken'),
  });
  await expect(lines(page).nth(3)).toContainText('This file could not be opened.');
});

test('reads files that were dropped while others were being read, and says what is wrong with each', async ({
  page,
}) => {
  await ready(page);
  await choose(page).setInputFiles([file('e-invoice.pdf', 'application/pdf'), text('notes.txt', 'no code here')]);
  await expect(page.getByRole('heading', { name: 'Reading file 1 of 2' })).toBeVisible();
  await choose(page).setInputFiles({
    name: 'invoice.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: Buffer.from('PK\x03\x04\0\0word'),
  });
  await expect(page.getByRole('heading', { name: '1 invoice checked, 2 not read' })).toBeVisible();
  await expect(lines(page).nth(2)).toContainText('This kind of file cannot be read here. Save it as a PDF');
});

test('does not blame a PDF when only the reader did not load', async ({ page }) => {
  await ready(page);
  await page.route(/\.m?js/, (r) => r.abort());
  await choose(page).setInputFiles(file('e-invoice.pdf', 'application/pdf'));
  await expect(lines(page)).toContainText('The reader did not load. Check your connection');
});

test('names the pages of a long file on which it found no code', async ({ page, browser }) => {
  const paper = await browser.newPage();
  const code = `<img style="width:12cm" src="data:image/jpeg;base64,${file('e-invoice-photo.jpg', '').buffer.toString('base64')}">`;
  await paper.setContent(
    ['Cover', code, 'Terms', 'More terms', code]
      .map((body) => `<section style="break-after:page">${body}</section>`)
      .join(''),
  );
  await paper.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  const buffer = await paper.pdf();
  await paper.close();
  await ready(page);
  await choose(page).setInputFiles({ name: 'bundle.pdf', mimeType: 'application/pdf', buffer });
  await expect(page.getByRole('heading', { name: '1 invoice checked' })).toBeVisible();
  await expect(pile(page).getByText('bundle.pdf, pages 1, 3–4')).toBeVisible();
});

test('checks files that were dropped before the service answered', async ({ page }) => {
  let answer = () => {};
  const held = new Promise<void>((done) => {
    answer = done;
  });
  await page.route('**/api/config', async (r) => {
    await held;
    await r.continue();
  });
  await page.goto('/check');
  await expect(pile(page)).toBeVisible();
  await page.evaluate((body) => {
    const files = new DataTransfer();
    files.items.add(new File([body], 'early.txt', { type: 'text/plain' }));
    document
      .querySelector('section[aria-label="Your invoices"] > div')!
      .dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: files }));
  }, sample);
  await expect(lines(page)).toContainText('Asking the register');
  answer();
  await expect(lines(page)).toContainText('Signed');
});

test('says when the register does not answer, and asks again', async ({ page }) => {
  await ready(page);
  const down = (url: URL) => url.origin !== new URL(page.url()).origin;
  await page.route(down, (r) => r.abort());
  await choose(page).setInputFiles(text('pasted.txt', sample));
  await expect(lines(page)).toContainText('No answer');
  await expect(page.getByRole('heading', { name: '0 invoices checked, 1 without an answer' })).toBeVisible();
  await page.unroute(down);
  await page.getByRole('button', { name: 'Ask again' }).click();
  await expect(lines(page)).toContainText('Signed');
  await expect(lines(page)).not.toContainText('No answer');
  await expect(page.getByRole('heading', { name: '1 invoice checked' })).toBeVisible();
});
