// The QR code of an e-invoice, read from a picture. The test picture is the
// portal's published sample, drawn like a photo held in a hand: tilted, a little
// out of focus and half in shadow.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const photo = new URL('./e-invoice-photo.jpg', import.meta.url).pathname;
const sample = readFileSync(new URL('../../../fixtures/in/nic_published_sample.jwt', import.meta.url), 'utf8').trim();
const text = (page: Page) => page.getByLabel('Text of the signed QR code');
const picture = (page: Page) => page.getByLabel('Read it from a picture');

test("reads the code from a photo, from a phone's full-size photo, and from a sideways one", async ({ page }) => {
  await page.goto('/#your-own');
  await picture(page).setInputFiles(photo);
  await expect(text(page)).toHaveValue(sample);

  // Twelve million pixels, with the code in one part of it.
  const redraw = (width: number, height: number, turn: number) =>
    page.evaluate(
      async ({ source, width, height, turn }) => {
        const image = Object.assign(new Image(), { src: source });
        await image.decode();
        const canvas = Object.assign(document.createElement('canvas'), { width, height });
        const draw = canvas.getContext('2d')!;
        draw.fillStyle = '#b9b4aa';
        draw.fillRect(0, 0, width, height);
        draw.translate(width / 2, height / 2);
        draw.rotate(turn);
        const side = Math.min(width, height) * 0.6;
        draw.drawImage(image, -side / 2, -side / 2, side, side);
        return canvas.toDataURL('image/jpeg', 0.85).split(',')[1]!;
      },
      { source: `data:image/jpeg;base64,${readFileSync(photo, 'base64')}`, width, height, turn },
    );
  for (const [width, height, turn] of [
    [4000, 3000, 0],
    [1500, 2000, Math.PI / 2],
  ] as const) {
    const buffer = Buffer.from(await redraw(width, height, turn), 'base64');
    await text(page).fill('');
    await picture(page).setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer });
    await expect(text(page)).toHaveValue(sample);
  }
  await expect(page.locator('section[aria-labelledby=tamper]').getByText('The key is a real one')).toBeVisible();
});

test('says what is wrong with a picture it cannot use', async ({ page }) => {
  await page.goto('/#your-own');
  await picture(page).setInputFiles({
    name: 'invoice.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7'),
  });
  await expect(page.getByText('This file is not a picture.')).toBeVisible();
  const dot = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  await picture(page).setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: dot });
  await expect(page.getByText('No QR code was found.')).toBeVisible();
  await expect(text(page)).toHaveValue('');
});

test('says that the reader did not load, and works once it does', async ({ page }) => {
  await page.route('**/*.wasm', (route) => route.abort());
  await page.goto('/#your-own');
  await picture(page).setInputFiles(photo);
  await expect(page.getByText('The reader did not load.')).toBeVisible();
  await page.unroute('**/*.wasm');
  await picture(page).setInputFiles(photo);
  await expect(text(page)).toHaveValue(sample);
});
