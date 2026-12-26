import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { exact, price } from '../src/lib/cover-math';

const result = (name: string) =>
  JSON.parse(readFileSync(new URL(`../../../eval/results/${name}.json`, import.meta.url), 'utf8'));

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

test('the contract refuses a signature after one character changes', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Signature valid')).toBeVisible();
  await page.getByRole('button', { name: 'Change one character' }).click();
  await expect(page.locator('section[aria-labelledby=tamper]').getByText('Refused')).toBeVisible();
  await page.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('Signature valid')).toBeVisible();
});

test('the published e-invoice has a real key, and visitors can check one of their own', async ({ page, request }) => {
  const { document } = await (
    await request.post('/api/demo/invoice', { data: { country: 'IN', total: 123.45 } })
  ).json();
  await page.goto('/');
  const box = page.locator('section[aria-labelledby=tamper]');
  await expect(box.getByText('The key is a real one')).toBeVisible();
  await box.getByText('Check an e-invoice of your own').click();
  const own = box.getByLabel('Text of the signed QR code');
  await own.fill(document);
  await expect(box.getByRole('heading', { name: 'Your e-invoice' })).toBeVisible();
  await expect(box.getByText('The key is a TEST key')).toBeVisible();
  await expect(box.getByText('123.45')).toBeVisible();
  for (const odd of ['not an invoice', 'a.b.c', 'x'.repeat(5_000), '😀'.repeat(50)]) {
    await own.fill(odd);
    await expect(box.getByText('Refused')).toBeVisible();
    await expect(box.getByRole('button', { name: 'Change one character' })).toBeDisabled();
  }
  await box.getByRole('button', { name: 'Back to the published one' }).click();
  await expect(box.getByText('The key is a real one')).toBeVisible();
});

test('a lender on another page gets straight to the box for their own e-invoice', async ({ page }) => {
  const own = page.getByLabel('Text of the signed QR code');
  await page.goto('/try');
  await page.getByRole('link', { name: 'Check a real Indian e-invoice of your own' }).click();
  await expect(own).toBeInViewport();
  await page.getByText('Check an e-invoice of your own').click();
  await expect(own).toBeHidden();
  await page.getByRole('link', { name: 'check an Indian e-invoice of your own' }).click();
  await expect(own).toBeInViewport();
});

test('the live replay gives the five expected answers', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('heading', { name: 'One invoice, offered three times' }).scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 400);
  await expect(page.getByText(/The contract answered all five in/)).toBeVisible();
  const rows = page.locator('section[aria-labelledby=replay] li');
  for (const [i, text] of [
    'Registered',
    'Refused',
    'Locked and advanced',
    'Refused',
    'Paid to Financier A',
  ].entries()) {
    await expect(rows.nth(i)).toContainText(text);
  }
  await expect(rows.nth(1)).toContainText('larger than the invoice itself');
  await expect(rows.nth(3)).toContainText('Another financier already owns this invoice.');
});

test('a page runs no foreign script and calls no address it does not need', async ({ page }) => {
  await page.goto('/seller');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const got = await page.evaluate(async () => {
    const refused: string[] = [];
    document.addEventListener('securitypolicyviolation', (e) => refused.push(e.effectiveDirective));
    document.body.append(Object.assign(document.createElement('script'), { textContent: 'window.foreign = true' }));
    const sent = await fetch('https://example.com/', { mode: 'no-cors' }).then(
      () => true,
      () => false,
    );
    await new Promise((done) => setTimeout(done, 100));
    return { ran: 'foreign' in window, sent, refused };
  });
  expect(got).toEqual({ ran: false, sent: false, refused: ['script-src-elem', 'connect-src'] });
});

for (const width of [1280, 375]) {
  for (const path of PAGES) {
    test(`${path} at ${width} px is accessible, quiet and fits`, async ({ page }) => {
      const problems: string[] = [];
      page.on('console', (m) => {
        if (m.type() === 'error') problems.push(m.text());
      });
      page.on('pageerror', (e) => problems.push(e.message));
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const answer = await page.goto(path);
      expect((await answer!.text()).slice(0, 1024)).toMatch(/<meta charset/i); // where browsers look for it
      await page.waitForLoadState('networkidle');
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      expect(problems).toEqual([]);
    });
  }
}

test('nothing runs over the edge of a very narrow screen, or at 400% zoom', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of PAGES) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    expect
      .soft(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path)
      .toBeLessThanOrEqual(0);
  }
});

test('every link to a place on a page finds that place', async ({ page }) => {
  test.setTimeout(180_000);
  const places = new Map<string, string>();
  for (const path of PAGES) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    for (const href of await page
      .locator('a[href*="#"]')
      .evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href))) {
      const { origin, pathname, hash } = new URL(href);
      if (origin === new URL(page.url()).origin && hash.length > 1)
        places.set(pathname + hash, places.get(pathname + hash) ?? path);
    }
  }
  expect(places.size).toBeGreaterThan(10);
  for (const [place, from] of places) {
    await page.goto('about:blank');
    await page.goto(place);
    await expect.soft(page.locator(place.slice(place.indexOf('#'))), `${place}, linked from ${from}`).toBeInViewport();
  }
});

test('a link to a box that is drawn late ends at that box', async ({ page }) => {
  await page.route('**/api/config', async (route) => {
    await new Promise((done) => setTimeout(done, 1500));
    await route.continue();
  });
  await page.goto('/build');
  await page.getByRole('link', { name: 'explorer', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Check a buyer or a seller' })).toBeInViewport();
});

test('the menu works with a keyboard and gives it back', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Menu' }).press('Enter');
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('navigation').or(page.locator('#menu')).getByRole('link', { name: /^Home/ }).first(),
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Menu' })).toBeFocused();
  // Whoever leaves the menu at its end does not wander about behind it.
  await page.keyboard.press('Enter');
  await page.locator('#menu a').last().focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('#menu')).toHaveCount(0);
});

test('names that were inked out are still inked in a high-contrast theme', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/');
  const ink = page.locator('.struck').first();
  await expect(ink).toHaveCSS('forced-color-adjust', 'none');
  await ink.scrollIntoViewIfNeeded();
  const [bar, paper] = await ink.evaluate((el) => [
    getComputedStyle(el).backgroundColor,
    getComputedStyle(document.body).backgroundColor,
  ]);
  expect(bar).not.toBe(paper);
});

for (const path of ['/twice', '/hide', '/try']) {
  test(`${path} shows its steps at once and stays still while the network is slow`, async ({ page }) => {
    await page.route('**/api/config', async (route) => {
      await new Promise((done) => setTimeout(done, 1500));
      await route.continue();
    });
    await page.setViewportSize({ width: 412, height: 823 });
    await page.goto(path);
    await expect(page.getByRole('button', { name: 'Connecting…' })).toBeDisabled();
    // A register that does not take proofs yet keeps the first button of /hide closed, and says so.
    await expect(page.getByRole('button', { name: 'Connecting…' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /an invoice$|^Opens with version 3$/ })).toBeVisible();
    await page.waitForTimeout(1000);
    const moved = await page.evaluate(
      () =>
        new Promise<number>((done) => {
          new PerformanceObserver((list) =>
            done(list.getEntries().reduce((sum, e) => sum + (e as unknown as { value: number }).value, 0)),
          ).observe({ type: 'layout-shift', buffered: true });
          setTimeout(() => done(0), 500);
        }),
    );
    expect(moved).toBeLessThan(0.05);
  });
}

test('a search that finds nothing does not leave the last record as its answer', async ({ page, request }) => {
  const { records } = (await (await request.get('/api/records?limit=1')).json()) as { records: { key: string }[] };
  await page.goto(`/explorer?key=${records[0]!.key}`);
  const record = page.getByRole('heading', { name: /^This invoice is / });
  await expect(record).toBeVisible();
  await page.getByLabel('Invoice', { exact: true }).fill('ab'.repeat(32));
  await page.getByRole('button', { name: 'Look it up' }).click();
  await expect(page.getByText('Nobody has registered this invoice here')).toBeVisible();
  await expect(record).toHaveCount(0);
  // And the other way round: a record opened from the list, or with the Back button, is not hidden by that search.
  const nobody = page.getByText('Nobody has registered this invoice here');
  await page
    .getByRole('main')
    .getByRole('link', { name: /, open the record$/ })
    .first()
    .click();
  await expect(record).toBeVisible();
  await expect(nobody).toHaveCount(0);
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(records[0]!.key));
  await expect(record).toBeVisible();
  await expect(nobody).toHaveCount(0);
});

test('a link to a closed section of the evidence page opens it', async ({ page }) => {
  await page.goto('/evidence#accounts');
  await expect(page.getByText('checks an ML-DSA-44 signature')).toBeVisible();
  await expect(page.getByText('Two visitors with passkeys and no money for fees')).toBeVisible();
  await expect(page.getByText('Neither account ever held XLM.')).toBeHidden();
});

test('the evidence page notices a transaction that did not end as written', async ({ page }) => {
  // Stands in for the public server and claims that everything succeeded, refusals included.
  await page.route('https://horizon-testnet.stellar.org/**', (r) =>
    r.fulfill({
      json: { successful: true, ledger: 5 },
      headers: { 'access-control-allow-origin': '*' },
    }),
  );
  await page.goto('/evidence');
  await page.getByRole('button', { name: 'Check every transaction on this page' }).click();
  const answer = page.getByText(/transactions are on the ledger with the result shown here/);
  await expect(answer).toBeVisible();
  const [right, all] = (await answer.innerText())
    .match(/^(\d+) of (\d+)/)!
    .slice(1)
    .map(Number);
  // The refusals recorded on the page: those of the replay and the two lending apps, plus every refusal of the notes, vault, exchange, local payment, accounts and cover runs that reached the ledger.
  const accepted = new Set(['REGISTERED', 'PLEDGED', 'FINANCED', 'PAID', 'PAID AGAIN', 'SETTLED', 'BOUGHT BACK']);
  const notesAccepted = new Set([
    'DEPOSITED',
    'FINANCED',
    'PAID',
    'SETTLED',
    'REDEEMED',
    'PLEDGED',
    'ISSUED',
    'TRANSFERRED',
    'POOL OPENED',
    'BOUGHT',
    'POOL CLOSED',
  ]);
  const coverAccepted = new Set([
    'DEPOSITED',
    'PLEDGED',
    'PAID',
    'OBSERVED',
    'COVERED',
    'CLAIMED',
    'RECOVERED',
    'REDEEMED',
  ]);
  type Step = { outcome: string; hash?: string };
  const refused = [
    ...[...result('replay').steps, ...result('two_lenders').steps].filter((s: Step) => !accepted.has(s.outcome)),
    ...[...result('notes_vault').steps, ...result('note_market').steps, ...result('local_pay').steps].filter(
      (s: Step) => !notesAccepted.has(s.outcome),
    ),
    ...result('accounts_testnet').steps.filter((s: Step) => s.hash && s.outcome.startsWith('REFUSED')),
    ...result('cover').steps.filter((s: Step) => s.hash && !coverAccepted.has(s.outcome)),
  ];
  expect(all! - right!).toBe(refused.length);
});

test('the market page shows the cover run from its results', async ({ page }) => {
  const cv = result('cover');
  await page.goto('/market');
  const section = page.locator('section[aria-labelledby=cover]');
  await expect(section.getByText(`${cv.cover.covered_usdc} USDC for ${cv.cover.premium_usdc} USDC`)).toBeVisible();
  await expect(section.getByText(`${cv.cover.paid_out_usdc} USDC to the financier`)).toBeVisible();
  await expect(page.getByText('refused in simulation, not sent')).toHaveCount(
    cv.steps.filter((s: { hash?: string }) => !s.hash).length,
  );
});

test('the explorer shows the payment record of a financed invoice, and what cover costs', async ({ page, request }) => {
  const { tokens } = await (await request.get('/api/config')).json();
  const key = 'ab'.repeat(32);
  const seller = 'GDNBORXYYQ5TEWWDUQQBBWLZ3MNMQ5JHYIPZXUW4FGPIWSZ5Y6IMQXYZ';
  const record = {
    key,
    seller,
    level: 3,
    jurisdiction: 0,
    face: '89762',
    currency: 'INR',
    test_key: 1,
    status: 1,
    offered: 0,
    owner: seller,
    token: tokens.USDC,
    advance: '80000000',
    owed: '100000000',
    paid: '0',
    external: 0,
    registered_at: '2026-12-20T10:00:00Z',
    buyer_ref: 'cd'.repeat(32),
    issued: 1,
    due: 1_900_000_000,
  };
  const history = (financed: number, paid: number) => ({
    financed,
    paid_by_due: paid,
    paid_late: 0,
    paid_time_unknown: 0,
    overdue: 1,
    late_now: 0,
    disputed: 0,
    closed_elsewhere: 0,
    test_keys: financed,
    first: '1',
    last: '2',
  });
  // The local network has no passport; this test brings its own.
  await page.route('**/api/config', async (r) =>
    r.fulfill({
      json: {
        ...(await (await r.fetch()).json()),
        passport: 'CCGHB54OUN2VCYJP4FCJL2TNUER7DBVDNGPSXUT2TDKFO37FDEHV4M7W',
      },
    }),
  );
  await page.route(`**/api/records/${key}`, (r) =>
    r.fulfill({ json: { record, events: [], blocked: [], similar: [] } }),
  );
  let late = false;
  await page.route(`**/api/records/${key}/standing`, (r) =>
    r.fulfill({
      json: {
        passport: 'CCGHB54OUN2VCYJP4FCJL2TNUER7DBVDNGPSXUT2TDKFO37FDEHV4M7W',
        cover: 'CA2RTGJ4OCILALUAE65CJXN7Y7BWLSAO4M2URZAIUSA5JVML4KFP25FG',
        buyer_named: true,
        buyer: history(4, 3),
        seller: history(9, 7),
        seen: { first: '1', overdue: false, disputed: false, done: false },
        held: null,
        quote: late ? null : { covered: '89900000', premium: '2247500', rate_bps: 250 },
        refused: late ? 24 : null,
        kept: { status: 1, at: '2026-12-21T00:00:00Z', tx: 'ef'.repeat(32) },
      },
    }),
  );
  await page.goto(`/explorer?key=${key}`);
  const panel = page.locator('section[aria-labelledby=payment-record]');
  await expect(panel.getByRole('row', { name: 'Paid by the date 3 7' })).toBeVisible();
  await expect(
    panel.getByText('Up to 8.99 USDC for 0.2248 USDC, a rate of 2.50% set by this buyer’s record.'),
  ).toBeVisible();
  const { violations } = await new AxeBuilder({ page })
    .include('section[aria-labelledby=payment-record]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  late = true;
  await page.reload();
  await expect(panel.getByText('This buyer has a financed invoice that is overdue')).toBeVisible();
});

const ROW = {
  seller: 'GDNBORXYYQ5TEWWDUQQBBWLZ3MNMQ5JHYIPZXUW4FGPIWSZ5Y6IMQXYZ',
  level: 3,
  jurisdiction: 0,
  face: '89762',
  currency: 'INR',
  test_key: 1,
  status: 0,
  offered: 1,
  owner: null,
  token: null,
  advance: '0',
  owed: '0',
  paid: '0',
  external: 0,
  buyer_ref: 'cd'.repeat(32),
  issued: 1,
  due: 1_900_000_000,
};
const at = (minute: number) => new Date(Date.UTC(2026, 11, 20, 10, minute)).toISOString();
const keyed = (n: number) => n.toString(16).padStart(64, '0');
/** Where a page of the list goes on: after the last invoice of the page before. */
const after = (n: number) => `${at(n)},${keyed(n)}`;

test('offers that a financier cannot take do not hide the older ones', async ({ page }) => {
  const asked: string[] = [];
  await page.route('**/api/records?offered=1**', (r) => {
    const before = new URL(r.request().url()).searchParams.get('before');
    asked.push(before ?? 'newest');
    // Two full pages of offers without proof, and one signed invoice behind them.
    const start = before === null ? 200 : before === after(151) ? 150 : 100;
    const records =
      start > 100
        ? Array.from({ length: 50 }, (_, i) => ({
            ...ROW,
            key: keyed(start - i),
            level: 0,
            registered_at: at(start - i),
          }))
        : [{ ...ROW, key: 'ef'.repeat(32), registered_at: at(50) }];
    return r.fulfill({ json: { records } });
  });
  await page.goto('/factor');
  await page.getByRole('button', { name: 'Use a throwaway test key' }).click();
  const queue = page.locator('section[aria-labelledby=queue]');
  await expect(queue.locator(`a[href="/explorer?key=${'ef'.repeat(32)}"]`)).toBeVisible();
  expect([...new Set(asked)]).toEqual(['newest', after(151), after(101)]);
});

test('a financier is told when an invoice on offer is past its due date', async ({ page }) => {
  await page.route('**/api/records?offered=1**', (r) =>
    r.fulfill({ json: { records: [{ ...ROW, key: 'ef'.repeat(32), registered_at: at(1), due: 1_766_620_800 }] } }),
  );
  await page.goto('/factor');
  const preview = page.locator('section[aria-labelledby=preview]').getByRole('article');
  await expect(preview).toContainText('Overdue');
  await expect(preview).toContainText('Was due 25 Dec 2025');
});

test('a seller whose invoice was taken by bank is told that the register saw no money', async ({ page }) => {
  await page.route('**/api/records?seller=**', (r) =>
    r.fulfill({
      json: {
        records: [
          {
            ...ROW,
            key: 'ef'.repeat(32),
            status: 1,
            offered: 0,
            owner: ROW.seller,
            advance: '80000000',
            owed: '100000000',
            external: 1,
            registered_at: at(1),
          },
        ],
      },
    }),
  );
  await page.goto('/seller');
  await page.getByRole('button', { name: 'Use a throwaway test key' }).click();
  const mine = page.locator('section[aria-labelledby=mine]').getByRole('article');
  await expect(mine).toContainText('who pays you outside the register. We cannot see whether they did');
});

test('the market page works out a premium the way the pool does', async ({ page }) => {
  await page.goto('/market#price');
  const math = page.locator('#price + p + div');
  const {
    cover: { advance_units },
    rules,
    history,
  } = result('cover');
  const premium = (overdue: number) =>
    exact(
      price(rules, BigInt(advance_units), 0n, { paid_by_due: history.after_first_payment.paid_by_due, overdue })
        .premium,
    );
  await expect(math.getByText(`${premium(0)} USDC`)).toBeVisible();
  await page.getByRole('button', { name: 'Seen overdue: one more' }).click();
  await expect(math.getByText('3.00% − 1 × 0.50% + 1 × 4.00% =')).toBeVisible();
  await expect(math.getByText(`${premium(1)} USDC`)).toBeVisible();
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Seen overdue: one more' }).click();
  await expect(math.getByText('lowered to the ceiling of')).toBeVisible();
  await page.getByRole('button', { name: 'Back to the recorded run' }).click();
  await expect(math.getByText('These are the recorded run’s numbers.')).toBeVisible();
  await page.getByLabel('Advance not yet paid back, in USDC').fill('abc');
  await expect(math.getByRole('alert')).toHaveText('Type an amount, such as 9.99.');
});

test('a buyer sees their own payment record and the cover rate it earns', async ({ page }) => {
  await page.route('**/api/config', async (r) =>
    r.fulfill({
      json: {
        ...(await (await r.fetch()).json()),
        passport: 'CCGHB54OUN2VCYJP4FCJL2TNUER7DBVDNGPSXUT2TDKFO37FDEHV4M7W',
      },
    }),
  );
  const history = {
    financed: 5,
    paid_by_due: 3,
    paid_late: 1,
    paid_time_unknown: 0,
    overdue: 1,
    late_now: 0,
    disputed: 0,
    closed_elsewhere: 0,
    test_keys: 5,
    first: '1',
    last: '2',
  };
  await page.route('**/api/passport/of/*', (r) =>
    r.fulfill({ json: { seller: null, buyer: [{ ref: 'ab'.repeat(32), via: 'account', history }] } }),
  );
  await page.goto('/buyer');
  await page.getByRole('button', { name: 'Use a throwaway test key' }).click();
  const own = page.locator('section[aria-labelledby=own-record]');
  await expect(own.getByText('takes 0.5 points off')).toBeVisible();
  await expect(own.getByRole('status')).toContainText('Financed5Paid by the date3Seen overdue1Cover rate now5.50%');
  history.late_now = 1;
  // The browser keeps the test key, so the desk opens on the same account.
  await page.reload();
  await expect(own.getByRole('status')).toContainText('Cover rate nowNo cover');
});

test('the evidence page shows what the demo has left to give', async ({ page }) => {
  await page.route('**/api/status', (r) =>
    r.fulfill({
      json: {
        treasury_usdc: '40000000000',
        gift_usdc: '250000000',
        gifts_today: 3,
        gifts_per_day: 100,
        cover_assets: '4684013178',
        cover_reserved: '53241705',
        vault_assets: null,
        synced_at: Date.now(),
      },
    }),
  );
  await page.goto('/evidence#demo');
  const demo = page.locator('#demo');
  await expect(demo.getByRole('status')).toContainText('Test USDC left to give4,000.00 USDC');
  await expect(demo.getByRole('status')).toContainText('Gifts given today3 of 100, 25.00 USDC each');
  await expect(demo.getByRole('status')).toContainText('Cover pool, not yet promised to a cover463.08 USDC');
  await expect(demo.getByRole('status')).toContainText('Vault capitalnot readable now');
});

test('the market page says how many invoices the passport was shown', async ({ page }) => {
  await page.route('**/api/config', async (r) =>
    r.fulfill({
      json: {
        ...(await (await r.fetch()).json()),
        passport: 'CCGHB54OUN2VCYJP4FCJL2TNUER7DBVDNGPSXUT2TDKFO37FDEHV4M7W',
      },
    }),
  );
  await page.route('**/api/passport', (r) =>
    r.fulfill({
      json: {
        watched: 44,
        read: 41,
        latest: [{ key: 'ab'.repeat(32), at: '2026-12-20T21:40:00Z', tx: 'ef'.repeat(32) }],
      },
    }),
  );
  await page.goto('/market');
  await expect(
    page
      .locator('section[aria-labelledby=cover]')
      .getByText('The service has shown the passport 41 financed invoices so far.'),
  ).toBeVisible();
});

test('the explorer checks a buyer by GSTIN, and sends only its hash', async ({ page }) => {
  await page.route('**/api/config', async (r) =>
    r.fulfill({
      json: {
        ...(await (await r.fetch()).json()),
        passport: 'CCGHB54OUN2VCYJP4FCJL2TNUER7DBVDNGPSXUT2TDKFO37FDEHV4M7W',
      },
    }),
  );
  const asked: string[] = [];
  const history = {
    financed: 6,
    paid_by_due: 5,
    paid_late: 1,
    paid_time_unknown: 0,
    overdue: 1,
    disputed: 0,
    closed_elsewhere: 0,
    test_keys: 6,
    first: '1',
    last: '2',
  };
  await page.route('**/api/passport/of/*', (r) => {
    const id = r.request().url().split('/').pop()!;
    asked.push(id);
    return r.fulfill({ json: { seller: null, buyer: [{ ref: id, via: 'reference', history }] } });
  });
  await page.goto('/explorer');
  const box = page.locator('section[aria-labelledby=party]');
  // One letter short: it could still be somebody's tax number, so it stays here.
  await box.getByLabel('GSTIN, account or reference').fill('29AAGCB7383J1Z');
  await box.getByRole('button', { name: 'Check the record' }).click();
  await expect(box.getByRole('alert')).toContainText('nothing was sent');
  expect(asked).toEqual([]);
  await box.getByLabel('GSTIN, account or reference').fill(' 29AAG CB7383J1Z4');
  await box.getByRole('button', { name: 'Check the record' }).click();
  await expect(box.getByRole('alert')).toHaveCount(0);
  await expect(box.getByRole('row', { name: 'Paid by the date 5' })).toBeVisible();
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatch(/^[0-9a-f]{64}$/);
});
