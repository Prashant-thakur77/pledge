// Runs Lighthouse on every page of a running site, several times each, and
// keeps the median run. Usage: node eval/lighthouse.ts [site URL]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { root, writeResult } from '../scripts/lib/net.ts';

const RUNS = 3;
const site = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
const { chromium } = createRequire(`${root}apps/web/package.json`)('@playwright/test') as {
  chromium: { executablePath(): string };
};
interface Report {
  lighthouseVersion: string;
  categories: Record<string, { score: number }>;
  audits: Record<string, { numericValue: number }>;
}
const median = (n: number[]) => n.sort((a, b) => a - b)[Math.floor(n.length / 2)]!;
const pages: Record<string, Record<string, number>> = {};
let version = '';
for (const path of [
  '/',
  '/twice',
  '/hide',
  '/try',
  '/check',
  '/how',
  '/fraud',
  '/market',
  '/build',
  '/seller',
  '/factor',
  '/buyer',
  '/explorer',
  '/evidence',
  '/withdraw',
  '/notice',
]) {
  const runs = Array.from({ length: RUNS }, () => {
    const file = `${root}target/lighthouse.json`;
    execFileSync(
      'npx',
      [
        '-y',
        'lighthouse@13',
        site + path,
        '--quiet',
        '--chrome-flags=--headless=new --no-sandbox',
        '--only-categories=performance,accessibility,best-practices,seo',
        '--output=json',
        `--output-path=${file}`,
      ],
      { stdio: 'ignore', env: { ...process.env, CHROME_PATH: chromium.executablePath() } },
    );
    return JSON.parse(readFileSync(file, 'utf8')) as Report;
  });
  version = runs[0]!.lighthouseVersion;
  const score = (name: string) => Math.round(median(runs.map((r) => r.categories[name]!.score)) * 100);
  pages[path] = {
    performance: score('performance'),
    accessibility: score('accessibility'),
    best_practices: score('best-practices'),
    seo: score('seo'),
    layout_shift: Number(median(runs.map((r) => r.audits['cumulative-layout-shift']!.numericValue)).toFixed(3)),
  };
  console.log(path.padEnd(10), JSON.stringify(pages[path]));
}
const worst = (name: string) => Math.min(...Object.values(pages).map((p) => p[name]!));
const local = new URL(site).hostname === 'localhost';
writeResult(local ? 'lighthouse_local' : 'lighthouse', {
  site,
  lighthouse: version,
  runs_per_page: RUNS,
  device: 'emulated phone',
  lowest: { performance: worst('performance'), accessibility: worst('accessibility') },
  pages,
});
if (worst('accessibility') < 95) process.exit(1);
