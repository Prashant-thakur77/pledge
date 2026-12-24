// A pile of e-invoices, checked in the browser: PDFs, photos and texts.
import { type Page, expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const file = (name: string, mimeType: string) => ({ name, mimeType, buffer: readFileSync(new URL(name, import.meta.url)) });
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
  await page.getByRole('button', { name: 'Try a sample pile of seven' }).click();
  await expect(page.getByRole('heading', { name: '7 invoices checked' })).toBeVisible();
  for (const [i, answer] of ['Signed, not registered', 'Looks like another', 'Signed', 'Signed and free', 'Altered', 'Already financed', 'Twice in this pile'].entries()) {
    await expect(lines(page).nth(i)).toContainText(answer);
  }
  await expect(lines(page).nth(6)).toContainText('monday-11.pdf');
  await page.getByRole('button', { name: '3 stop' }).click();
  await expect(lines(page)).toHaveCount(3);

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download as a spreadsheet' }).click()]);
  const sheet = readFileSync((await download.path())!, 'utf8').split('\r\n');
  expect(sheet).toHaveLength(8);
  expect(sheet[5]).toContain('"Altered"');

  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(page.getByRole('button', { name: 'Try a sample pile of seven' })).toBeVisible();
});

test('reads a PDF with three copies of one invoice and a payment code, a photo, and a file it cannot use', async ({ page }) => {
  await ready(page);
  const sent: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET') sent.push(r.postData() ?? ''); });
  await choose(page).setInputFiles([file('e-invoice.pdf', 'application/pdf'), file('e-invoice-photo.jpg', 'image/jpeg'), text('notes.txt', 'no code here')]);
  await expect(page.getByRole('heading', { name: '3 invoices checked' })).toBeVisible();
  await expect(lines(page).nth(0)).toContainText('e-invoice.pdf');
  await expect(lines(page).nth(0)).toContainText('Signed');
  await expect(lines(page).nth(1)).toContainText('It is the same invoice as in e-invoice.pdf.');
  await expect(lines(page).nth(2)).toContainText('No signed QR code was found in it.');
  // The page promises that the invoice stays in the browser.
  expect(sent.length).toBeGreaterThan(0);
  for (const body of sent) expect(body).not.toContain(sample.split('.')[1]!.slice(0, 40));

  await choose(page).setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 broken') });
  await expect(lines(page).nth(3)).toContainText('This file could not be opened.');
});

test('says when the register does not answer, and asks again', async ({ page }) => {
  await ready(page);
  const down = (url: URL) => url.origin !== new URL(page.url()).origin;
  await page.route(down, (r) => r.abort());
  await choose(page).setInputFiles(text('pasted.txt', sample));
  await expect(lines(page)).toContainText('No answer');
  await page.unroute(down);
  await page.getByRole('button', { name: 'Ask again' }).click();
  await expect(lines(page)).toContainText('Signed');
  await expect(lines(page)).not.toContainText('No answer');
});
