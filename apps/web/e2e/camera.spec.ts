// The QR code of an e-invoice, read by a camera.
import { expect, test, type Page } from '@playwright/test';
import { copyFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sample = readFileSync(new URL('../../../fixtures/in/nic_published_sample.jwt', import.meta.url), 'utf8').trim();
const text = (page: Page) => page.getByLabel('Text of the signed QR code');

// The camera that the browser finds. A file of one picture is a film with one frame. Only the full browser has a camera.
const film = join(tmpdir(), 'pledge-e-invoice.mjpeg');
test.beforeAll(() => copyFileSync(new URL('./e-invoice-photo.jpg', import.meta.url), film));
test.use({
  channel: 'chromium',
  launchOptions: { args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${film}`] },
});

test('says that there is no camera when the visitor refuses it', async ({ page }) => {
  await page.goto('/#your-own');
  await page.getByRole('button', { name: 'Scan with the camera' }).click();
  await expect(page.getByText('The camera is not available.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Scan with the camera' })).toBeVisible();
});

test('reads the code from the camera, then turns it off', async ({ page, context }) => {
  await context.grantPermissions(['camera']);
  await page.addInitScript(() => {
    const media = navigator.mediaDevices;
    const ask = media.getUserMedia.bind(media);
    const streams: MediaStream[] = [];
    let answer = Promise.resolve();
    Object.assign(window, {
      hold: () => {
        answer = new Promise((done) => Object.assign(window, { answer: done }));
      },
      on: () => streams.flatMap((s) => s.getTracks()).filter((t) => t.readyState === 'live').length,
      asked: () => streams.length,
    });
    media.getUserMedia = async (o) => {
      const s = await ask(o);
      streams.push(s);
      await answer;
      return s;
    };
  });
  const call = (name: 'on' | 'asked' | 'hold' | 'answer') =>
    page.evaluate((n) => (window as unknown as Record<string, () => number>)[n]!(), name);
  await page.goto('/#your-own');
  await page.getByRole('button', { name: 'Scan with the camera' }).click();
  await expect(text(page)).toHaveValue(sample);
  await expect(page.getByLabel('Camera view')).toBeHidden();
  expect(await call('asked')).toBe(1);
  expect(await call('on')).toBe(0);

  // Closed while the visitor is still being asked for permission.
  await text(page).fill('');
  await call('hold');
  await page.getByRole('button', { name: 'Scan with the camera' }).click();
  await page.getByRole('button', { name: 'Stop the camera' }).click();
  await expect.poll(() => call('asked')).toBe(2);
  await call('answer');
  await expect.poll(() => call('on')).toBe(0);
});
