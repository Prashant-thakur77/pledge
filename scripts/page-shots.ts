// Photographs the top of the pages that the README shows.
// Usage: node scripts/page-shots.ts [site URL] [page ...]   (default: the live site, every page)
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { root } from './lib/net.ts';

// Playwright is installed with the site, not at the root.
interface Page {
  goto(url: string, o: object): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  screenshot(o: object): Promise<unknown>;
}
interface Browser {
  newPage(o: object): Promise<Page>;
  close(): Promise<void>;
}
const { chromium } = createRequire(`${root}apps/web/package.json`)('@playwright/test') as {
  chromium: { launch(): Promise<Browser> };
};
const site = (process.argv[2] ?? 'https://pledge.prashantthakur.dev').replace(/\/$/, '');
const PAGES =
  process.argv.length > 3
    ? process.argv.slice(3)
    : [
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
      ];
const out = `${root}docs/images/pages`;
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
for (const path of PAGES) {
  await page.goto(site + path, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  const name = path === '/' ? 'home' : path.slice(1);
  await page.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 88 });
  console.log(`${name}.jpg`);
}
await browser.close();
