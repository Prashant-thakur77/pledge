// Plays the page /twice and photographs its two rounds side by side, for the README.
// Usage: node scripts/twice-picture.ts [site URL]   (default: the live site)
import { createRequire } from 'node:module';
import { root } from './lib/net.ts';

// Playwright is installed with the site, not at the root.
interface Locator {
  click(): Promise<void>;
  waitFor(o?: object): Promise<void>;
  screenshot(o?: object): Promise<Buffer>;
  first(): Locator;
}
interface Page {
  goto(url: string, o?: object): Promise<unknown>;
  getByRole(role: string, o: object): Locator;
  getByText(text: string): Locator;
  locator(css: string, o?: object): Locator;
  waitForTimeout(ms: number): Promise<void>;
  setContent(html: string): Promise<void>;
  addStyleTag(o: object): Promise<unknown>;
  setDefaultTimeout(ms: number): void;
}
interface Browser {
  newPage(o: object): Promise<Page>;
  close(): Promise<void>;
}
const { chromium } = createRequire(`${root}apps/web/package.json`)('@playwright/test') as {
  chromium: { launch(): Promise<Browser> };
};

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1200, height: 900 },
  deviceScaleFactor: 2,
  reducedMotion: 'reduce',
});
page.setDefaultTimeout(120_000);
await page.goto(`${(process.argv[2] ?? 'https://pledge.prashantthakur.dev').replace(/\/$/, '')}/twice`);
await page.addStyleTag({ content: 'header{display:none!important}' });
const press = async (name: string, until: string) => {
  await page.getByRole('button', { name }).click();
  await page.getByText(until).first().waitFor();
};
await press('Get an invoice', 'Sell it to App A');
await press('Sell it to App A', 'Sell it to App B too');
await press('Sell it to App B too', 'You were paid twice');
await press('Sell it to App A', 'App A has it');
await press('Sell it to App B too', 'You were paid once.');
// The refused call is sent to the ledger a few seconds later, and the tills are read again a moment after each sale.
await page.getByText('It failed on the ledger').first().waitFor();
await page.waitForTimeout(4_000);
const rounds = [];
for (const title of ['Round one', 'Round two'])
  rounds.push(await page.locator('ol > li', { hasText: title }).first().screenshot());
await page.setContent(`<body style="margin:0;background:#f7f2e9"><main style="display:flex;gap:20px;padding:20px;align-items:flex-start">
  ${rounds.map((r) => `<img style="width:570px;border:1px solid #d8cfc2;border-top:2px solid #211a16" src="data:image/png;base64,${r.toString('base64')}">`).join('')}</main></body>`);
await page.locator('main').screenshot({ path: `${root}docs/images/twice.png` });
await browser.close();
