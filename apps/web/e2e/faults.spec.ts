// Breaks what the site depends on, one thing at a time. Every page must still
// show itself, and nothing may throw.
import { type Page, expect, test } from '@playwright/test';

const PAGES = [
  '/',
  '/try',
  '/twice',
  '/hide',
  '/how',
  '/fraud',
  '/market',
  '/build',
  '/seller',
  '/check',
  '/factor',
  '/buyer',
  '/explorer',
  '/evidence',
  '/withdraw',
  '/notice',
];

const FAULTS: Record<string, (page: Page) => Promise<unknown>> = {
  'the browser blocks storage': (page) =>
    page.addInitScript(() => {
      for (const name of ['localStorage', 'sessionStorage']) {
        Object.defineProperty(window, name, {
          get() {
            throw new DOMException('Access is denied for this document.', 'SecurityError');
          },
        });
      }
    }),
  'the browser kept something damaged': (page) =>
    page.addInitScript(() => {
      const read = Storage.prototype.getItem;
      Storage.prototype.getItem = function (name: string) {
        return name.startsWith('pledge.') ? '{"damaged' : read.call(this, name);
      };
    }),
  'the service does not answer': (page) => page.route('**/api/**', (r) => r.abort()),
  'the service answers with an error page': (page) =>
    page.route('**/api/**', (r) => r.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' })),
  'the network does not answer': async (page) => {
    await page.route(
      (url) => url.origin !== new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin,
      (r) => r.abort(),
    );
  },
};

for (const [name, cause] of Object.entries(FAULTS)) {
  test(`every page stands when ${name}`, async ({ page }) => {
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(`${new URL(page.url()).pathname}: ${e.message}`));
    await cause(page);
    for (const path of PAGES) {
      await page.goto(path);
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
      await expect.soft(page.locator('main h1').first(), path).toBeVisible({ timeout: 5000 });
      await expect.soft(page.getByText('This page broke'), path).toHaveCount(0);
      await expect
        .soft(page.getByText(/Unexpected token|is not valid JSON|Failed to fetch|\[object Object\]/), path)
        .toHaveCount(0, { timeout: 2000 });
    }
    expect(problems).toEqual([]);
  });
}

const KEY = 'ab'.repeat(32);

test('silence is never shown as an answer', async ({ page }) => {
  await page.route('**/api/records**', (r) => r.abort());
  await page.route('**/api/records/**', (r) =>
    r.fulfill({ status: 503, json: { error: 'The Stellar network did not answer.' } }),
  );
  await page.route('**/api/ack-requests**', (r) =>
    r.fulfill({ status: 502, contentType: 'text/html', body: 'Bad gateway' }),
  );
  // The one thing a financier must not be told by mistake.
  await page.goto('/explorer');
  await page.getByLabel('Invoice', { exact: true }).fill(KEY);
  await page.getByRole('button', { name: 'Look it up' }).click();
  await expect(page.getByText('The Stellar network did not answer.')).toBeVisible();
  await expect(page.getByText('Nobody has registered this invoice here')).toHaveCount(0);
  await page.goto('/factor');
  await expect(page.getByText('No answer came back. Check your connection and try again.').first()).toBeVisible();
  await expect(page.getByText('Nothing at the moment.')).toHaveCount(0);
});

test('a "no" from the register is shown as one, and an IRN is not sent as it is', async ({ page }) => {
  const sent: string[] = [];
  // What goes to the ledger's server is base64.
  page.on('request', (r) =>
    sent.push(
      r.url(),
      r.postData() ?? '',
      ...[...(r.postData() ?? '').matchAll(/[A-Za-z0-9+/]{40,}=*/g)].map(([b]) =>
        Buffer.from(b, 'base64').toString('hex'),
      ),
    ),
  );
  await page.route('**/api/records/*', (r) =>
    r.fulfill({ status: 404, json: { error: 'This invoice is not in the register.' } }),
  );
  await page.goto('/explorer');
  await page.getByLabel('Invoice', { exact: true }).fill(KEY);
  await page.getByRole('button', { name: 'Look it up' }).click();
  await expect(page.getByText('Nobody has registered this invoice here')).toBeVisible();
  expect(sent.some((s) => /\/api\/records\/[0-9a-f]{64}$/.test(s))).toBe(true);
  expect(sent.filter((s) => s.includes(KEY))).toEqual([]);
  // The visitor can say that it is a key.
  await page.getByRole('button', { name: 'look it up as a key' }).click();
  await expect.poll(() => sent.some((s) => s.includes(KEY))).toBe(true);
});

test('the demos on the home page do not call a dead network a refusal', async ({ page }) => {
  const elsewhere = (url: URL) => url.origin !== new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin;
  await page.route(elsewhere, (r) => r.abort());
  await page.goto('/');
  const tamper = page.locator('section[aria-labelledby=tamper]');
  await expect(tamper.getByText('No answer', { exact: true })).toBeVisible();
  await expect(tamper.getByText('Refused')).toHaveCount(0);
  await page.getByRole('heading', { name: 'One invoice, offered three times' }).scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 400);
  await expect(page.locator('section[aria-labelledby=replay] li').last()).toContainText('No answer');
  await expect(page.getByText(/The contract answered all five in/)).toHaveCount(0);
  // One bad moment does not end the demo.
  await page.unroute(elsewhere);
  await tamper.getByRole('button', { name: 'Ask again' }).click();
  await expect(tamper.getByText('Signature valid')).toBeVisible();
});

test('a list that the service kept from before says that it is old', async ({ page }) => {
  await page.route('**/api/records?**', async (r) => {
    const answer = await r.fetch();
    await r.fulfill({ response: answer, headers: { ...answer.headers(), 'x-kept': 'stale' } });
  });
  // It keeps no list of refusals.
  await page.route('**/api/blocked', (r) =>
    r.fulfill({ status: 500, json: { error: 'The service is not answering.' } }),
  );
  for (const path of ['/explorer', '/factor']) {
    await page.goto(path);
    await expect(page.getByText(/kept from before, which can be days old/).first(), path).toBeVisible();
  }
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.goto('/explorer');
  await expect(page.getByRole('heading', { name: 'The register now' })).toBeVisible();
  await expect(page.getByText(/kept from before/)).toHaveCount(0);
});

test('a page that found no service goes on by itself when it is back', async ({ page }) => {
  await page.route('**/api/config', (r) => r.abort());
  await page.goto('/try');
  await expect(page.getByText('The service is not answering. This page keeps asking.').first()).toBeVisible();
  await page.unroute('**/api/config');
  await expect(page.getByRole('button', { name: 'Make and register an invoice' })).toBeEnabled();
  await expect(page.getByText('The service is not answering.')).toHaveCount(0);
});

test('a page that breaks says so, and the rest of the site stays', async ({ page }) => {
  // A shape the page does not expect, from a service it trusts.
  await page.route('**/api/records?**', (r) => r.fulfill({ json: { records: [null] } }));
  await page.goto('/explorer');
  await expect(page.getByRole('heading', { name: 'This page broke' })).toBeVisible();
  await expect(page.getByRole('navigation').first()).toBeVisible();
  await page.unroute('**/api/records?**');
  await page.getByRole('button', { name: 'Load it again' }).click();
  await expect(page.getByRole('heading', { name: 'The register now' })).toBeVisible();
});

test('a trial page that has nothing left to give today does not tell the visitor to press again', async ({ page }) => {
  const why = 'Your network address has had its share of test money for today. Try again tomorrow.';
  await page.route('**/api/demo/invoice', (r) => r.fulfill({ status: 422, json: { error: why } }));
  for (const [path, button] of [
    ['/twice', 'Get an invoice'],
    ['/try', 'Make and register an invoice'],
  ] as const) {
    await page.goto(path);
    await page.getByRole('button', { name: button }).click();
    await expect(page.getByText(why)).toContainText('Until then, the recorded runs show the rest.');
    await expect(page.getByText('You can press the button again')).toHaveCount(0);
  }
});
